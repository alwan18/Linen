use super::VaultDb;
use crate::models::{Asset, Collection, SyncInfo, VaultState};
use chrono::Local;
use rusqlite::{params, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::error::Error;
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use uuid::Uuid;

const MANIFEST: &str = "linen-vault.json";

// Older exports may lack sync metadata. Restore only portable library data.
#[derive(Deserialize)]
struct Snapshot {
    assets: Vec<Asset>,
    collections: Vec<Collection>,
    theme: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Export {
    exported_at: String,
    #[serde(flatten)]
    state: VaultState,
}

pub(super) fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temp = path.with_file_name(format!(".linen-{}.tmp", Uuid::new_v4()));
    let mut file = fs::File::create_new(&temp)?;
    let result = file
        .write_all(bytes)
        .and_then(|_| file.sync_all())
        .and_then(|_| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

impl VaultDb {
    pub(super) fn initialize_manifest_tracking(&self) -> rusqlite::Result<()> {
        let status = if self.vault_dir.join(MANIFEST).exists() {
            "Pending"
        } else {
            "Never"
        };
        self.conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('manifest_status', ?1)",
            [status],
        )?;

        // The pending flag commits (or rolls back) with the edit, including a crash before export.
        for table in ["assets", "asset_tags", "collections"] {
            for event in ["INSERT", "UPDATE", "DELETE"] {
                self.conn.execute_batch(&format!(
                    "CREATE TRIGGER IF NOT EXISTS mark_pending_{table}_{event}
                     AFTER {event} ON {table} BEGIN
                         UPDATE settings SET value='Pending'
                         WHERE key='manifest_status' AND value!='Pending';
                     END;"
                ))?;
            }
        }
        Ok(())
    }

    pub(super) fn manifest_status(&self) -> rusqlite::Result<String> {
        let status: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key='manifest_status'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        match status {
            Some(value) if value == "Never" || self.vault_dir.join(MANIFEST).is_file() => Ok(value),
            _ => Ok("Pending".into()),
        }
    }

    pub(super) fn recover_manifest(&self) -> Result<(), Box<dyn Error>> {
        let path = self.vault_dir.join(MANIFEST);
        if !path.try_exists()? {
            return Ok(());
        }
        let snapshot: Snapshot = serde_json::from_slice(&fs::read(&path)?)
            .map_err(|e| format!("Cannot restore {}: {e}", path.display()))?;
        if let Some(theme) = snapshot.theme {
            self.conn.execute(
                "INSERT INTO settings (key, value) VALUES ('theme', ?1)",
                [theme],
            )?;
        }
        for collection in snapshot.collections {
            self.conn.execute(
                "INSERT INTO collections (id, name, parent, icon, sort_order)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    collection.id,
                    collection.name,
                    collection.parent,
                    collection.icon,
                    collection.sort_order
                ],
            )?;
        }

        let mut insert = self.conn.prepare(
            "INSERT INTO assets (
                 id, title, filename, file_path, seed_url, poster_url, notes, url, dimensions,
                 size_label, size_bytes, asset_type, duration, imported, rating, folder,
                 collection_group, colors_json, tone, height, bookmarked, trashed, sha256, sort_index
             ) VALUES (
                 ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12,
                 ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24
             )",
        )?;
        let mut insert_tag = self
            .conn
            .prepare("INSERT INTO asset_tags (asset_id, tag) VALUES (?1, ?2)")?;
        let assets_dir = fs::canonicalize(self.vault_dir.join("assets"))?;
        for (position, asset) in snapshot.assets.into_iter().enumerate() {
            let file = self.restore_path(&assets_dir, &asset.file_path)?;
            let poster = asset
                .poster_url
                .as_deref()
                .map(|p| self.restore_path(&assets_dir, p))
                .transpose()?;
            insert.execute(params![
                asset.id,
                asset.title,
                asset.filename,
                file,
                asset.seed_url,
                poster,
                asset.notes,
                asset.url,
                asset.dimensions,
                asset.size,
                asset.size_bytes,
                asset.asset_type,
                asset.duration,
                asset.imported,
                asset.rating,
                asset.folder,
                asset.collection_group,
                serde_json::to_string(&asset.colors)?,
                asset.tone,
                asset.height,
                asset.bookmarked,
                asset.trashed,
                asset.sha256,
                position
            ])?;
            for tag in asset.tags {
                insert_tag.execute(params![asset.id, tag])?;
            }
        }
        Ok(())
    }

    fn restore_path(&self, assets_dir: &Path, raw: &str) -> Result<String, String> {
        let relative = self.normalize_to_vault_relative(raw);
        let resolved = self
            .resolve_vault_asset_strict(&relative)
            .map_err(|e| format!("Cannot restore {relative}: {e}"))?;
        let local = resolved
            .strip_prefix(assets_dir)
            .map_err(|_| format!("Cannot restore {relative} outside the vault"))?;
        Ok(format!("assets/{}", local.display()))
    }

    pub fn write_sync_manifest(&self) -> Result<SyncInfo, String> {
        self.export_manifest().map_err(|e| e.to_string())
    }

    fn export_manifest(&self) -> Result<SyncInfo, Box<dyn Error>> {
        let tx = Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        let mut state = self.load_state()?;
        let now = Local::now();
        state.sync.last_synced_label = now.format("%Y-%m-%d %H:%M:%S").to_string();
        let sync = state.sync.clone();
        state.sync.vault_session.clear();
        for asset in &mut state.assets {
            asset.file_path = self.normalize_to_vault_relative(&asset.file_path);
            if let Some(poster) = &mut asset.poster_url {
                *poster = self.normalize_to_vault_relative(poster);
            }
        }
        let payload = serde_json::to_vec_pretty(&Export {
            exported_at: now.to_rfc3339(),
            state,
        })?;
        write_atomic(&self.vault_dir.join(MANIFEST), &payload)?;
        tx.execute(
            "UPDATE settings SET value = ?1 WHERE key='manifest_status'",
            [&sync.last_synced_label],
        )?;
        tx.commit()?;
        Ok(sync)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::AssetUpdatePayload;
    use serde_json::{json, Value};
    use std::path::PathBuf;

    fn temp_vault() -> PathBuf {
        std::env::temp_dir().join(format!("linen_manifest_{}", Uuid::new_v4()))
    }

    #[test]
    fn portable_restore_is_atomic_and_retryable() {
        let source_dir = temp_vault();
        let mut source = VaultDb::open(source_dir.clone(), None).unwrap();
        source.set_theme("light").unwrap();
        source.create_collection("Photos", None, None).unwrap();
        let sample = source_dir.join("one.svg");
        fs::write(&sample, b"one").unwrap();
        let (asset, _) = source.import_file(&sample, "Photos").unwrap();
        source.add_tag(&asset.id, "blue").unwrap();
        fs::write(&sample, b"two").unwrap();
        let (other, _) = source.import_file(&sample, "").unwrap();
        let change: AssetUpdatePayload = serde_json::from_value(json!({
            "id": other.id, "trashed": true, "bookmarked": true
        }))
        .unwrap();
        source.update_asset(&change).unwrap();
        let sync = source.write_sync_manifest().unwrap();
        assert_eq!(sync.total_assets, 1);
        assert_eq!(sync.vault_session, source.vault_session);

        let destination = temp_vault();
        fs::create_dir_all(destination.join("assets")).unwrap();
        let manifest = destination.join(MANIFEST);
        let original = fs::read(source_dir.join(MANIFEST)).unwrap();
        let mut snapshot: Value = serde_json::from_slice(&original).unwrap();
        assert!(snapshot["sync"].get("vaultSession").is_none());
        assert!(snapshot["exportedAt"].is_string());
        let rows = snapshot["assets"].as_array_mut().unwrap();
        assert_eq!(rows.len(), 2);
        for row in rows.iter() {
            let path = row["filePath"].as_str().unwrap();
            fs::copy(source_dir.join(path), destination.join(path)).unwrap();
        }
        let mut incomplete = json!({"assets": rows, "collections": []});
        incomplete["assets"][1]["filePath"] = json!("assets/missing.svg");
        fs::write(&manifest, incomplete.to_string()).unwrap();
        assert!(VaultDb::open(destination.clone(), None).is_err());
        assert_eq!(
            fs::read_to_string(&manifest).unwrap(),
            incomplete.to_string()
        );
        // Force a constraint error after the first row has been inserted.
        rows[1]["id"] = rows[0]["id"].clone();
        let invalid = serde_json::to_vec(&snapshot).unwrap();
        fs::write(&manifest, &invalid).unwrap();
        for _ in 0..2 {
            assert!(VaultDb::open(destination.clone(), None).is_err());
            assert_eq!(fs::read(&manifest).unwrap(), invalid);
        }

        fs::write(&manifest, &original).unwrap();
        let restored = VaultDb::open(destination.clone(), None).unwrap();
        assert_eq!(fs::read(&manifest).unwrap(), original);
        let state = restored.load_state().unwrap();
        assert_eq!(state.theme, "light");
        assert_eq!(state.collections[0].name, "Photos");
        assert_eq!(state.assets.len(), 2);
        assert_eq!(state.sync.total_assets, 1);
        assert_eq!(state.assets[0].id, other.id);
        assert!(state.assets[0].trashed && state.assets[0].bookmarked);
        assert_eq!(state.assets[1].tags, ["Photos", "blue"]);
        assert_eq!(state.assets[1].sha256, asset.sha256);
        assert!(Path::new(&state.assets[1].file_path).starts_with(&destination));
        restored.write_sync_manifest().unwrap();
        let exported: Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
        let source_snapshot: Value = serde_json::from_slice(&original).unwrap();
        assert_eq!(exported["assets"], source_snapshot["assets"]);
        assert_eq!(exported["collections"], source_snapshot["collections"]);
        drop(restored);
        drop(source);
        fs::remove_dir_all(destination).unwrap();
        fs::remove_dir_all(source_dir).unwrap();
    }

    #[test]
    fn failed_export_stays_pending_across_restart() {
        let dir = temp_vault();
        let mut db = VaultDb::open(dir.clone(), None).unwrap();
        assert_eq!(db.load_state().unwrap().sync.last_synced_label, "Never");
        let sync = db.write_sync_manifest().unwrap();
        db.set_theme("dark").unwrap();
        assert_eq!(
            db.load_state().unwrap().sync.last_synced_label,
            sync.last_synced_label
        );
        db.create_collection("Notes", None, None).unwrap();
        let manifest = dir.join(MANIFEST);
        fs::remove_file(&manifest).unwrap();
        fs::create_dir(&manifest).unwrap();
        assert!(db.write_sync_manifest().is_err());
        drop(db);
        fs::remove_dir(&manifest).unwrap();
        let db = VaultDb::open(dir.clone(), None).unwrap();
        assert_ne!(sync.vault_session, db.vault_session);
        assert_eq!(db.load_state().unwrap().sync.last_synced_label, "Pending");
        let exported = db.write_sync_manifest().unwrap();
        assert_ne!(exported.last_synced_label, "Pending");
        drop(db);
        let db = VaultDb::open(dir.clone(), None).unwrap();
        assert_eq!(
            db.load_state().unwrap().sync.last_synced_label,
            exported.last_synced_label
        );
        drop(db);
        fs::remove_dir_all(dir).unwrap();
    }
}
