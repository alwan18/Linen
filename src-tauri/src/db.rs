use crate::color::{analyze_image_file, format_bytes};
use crate::models::{Asset, AssetUpdatePayload, Collection, SyncInfo, VaultState};
use chrono::Local;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension, Result};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use uuid::Uuid;

mod manifest;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteResult {
    pub deleted: usize,
    pub cleanup_errors: Vec<String>,
}

pub struct ImportBytesRequest<'a> {
    pub bytes: &'a [u8],
    pub orig_name: &'a str,
    pub ext_upper: &'a str,
    pub custom_title: Option<&'a str>,
    pub custom_notes: Option<&'a str>,
    pub source_url: Option<&'a str>,
    pub poster_bytes: Option<&'a [u8]>,
    pub folder: &'a str,
    pub extra_tags: &'a [String],
    pub width_hint: Option<u32>,
    pub height_hint: Option<u32>,
    pub duration_hint: Option<&'a str>,
}

pub struct VaultDb {
    pub vault_dir: PathBuf,
    pub vault_session: String,
    pub seed_dir: Option<PathBuf>,
    pub conn: Connection,
}

impl VaultDb {
    pub fn open_read_only(vault_dir: PathBuf) -> Result<Self> {
        let db_path = vault_dir.join("vault.db");
        let conn = Connection::open_with_flags(
            db_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        conn.busy_timeout(Duration::from_millis(3000))?;
        Ok(Self {
            vault_dir,
            vault_session: Uuid::new_v4().to_string(),
            seed_dir: None,
            conn,
        })
    }

    pub fn open(
        vault_dir: PathBuf,
        seed_dir: Option<PathBuf>,
    ) -> Result<Self, Box<dyn std::error::Error>> {
        fs::create_dir_all(vault_dir.join("assets"))
            .map_err(|_| rusqlite::Error::InvalidPath(vault_dir.join("assets")))?;
        let db_path = vault_dir.join("vault.db");
        let mut db = Self {
            vault_dir,
            vault_session: Uuid::new_v4().to_string(),
            seed_dir,
            conn: Connection::open(db_path)?,
        };
        db.conn.busy_timeout(Duration::from_secs(5))?;
        db.conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;",
        )?;

        // Schema and restore commit together. A failed restore must be retried on reopen.
        let tx = rusqlite::Transaction::new_unchecked(
            &db.conn, rusqlite::TransactionBehavior::Immediate,
        )?;
        let initialized: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='assets')",
            [],
            |row| row.get(0),
        )?;
        tx.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS assets (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                filename TEXT NOT NULL,
                file_path TEXT NOT NULL,
                seed_url TEXT,
                poster_url TEXT,
                notes TEXT NOT NULL DEFAULT '',
                url TEXT NOT NULL DEFAULT '',
                dimensions TEXT NOT NULL DEFAULT '',
                size_label TEXT NOT NULL DEFAULT '',
                size_bytes INTEGER NOT NULL DEFAULT 0,
                asset_type TEXT NOT NULL DEFAULT 'JPG',
                duration TEXT,
                imported TEXT NOT NULL,
                rating INTEGER NOT NULL DEFAULT 0,
                folder TEXT NOT NULL DEFAULT 'Architecture',
                collection_group TEXT NOT NULL DEFAULT 'Inspiration',
                colors_json TEXT NOT NULL DEFAULT '[]',
                tone TEXT NOT NULL DEFAULT 'blue',
                height INTEGER NOT NULL DEFAULT 220,
                bookmarked INTEGER NOT NULL DEFAULT 0,
                trashed INTEGER NOT NULL DEFAULT 0,
                sha256 TEXT NOT NULL DEFAULT '',
                sort_index INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS asset_tags (
                asset_id TEXT NOT NULL,
                tag TEXT NOT NULL,
                PRIMARY KEY (asset_id, tag),
                FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS collections (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                parent TEXT,
                icon TEXT NOT NULL DEFAULT 'folder',
                sort_order INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_assets_sha256 ON assets(sha256);
            CREATE INDEX IF NOT EXISTS idx_assets_url ON assets(url);
            CREATE INDEX IF NOT EXISTS idx_assets_trashed ON assets(trashed);
            CREATE INDEX IF NOT EXISTS idx_assets_folder ON assets(folder);
            CREATE INDEX IF NOT EXISTS idx_assets_collection_group ON assets(collection_group);
            ",
        )?;

        db.initialize_manifest_tracking()?;
        if !initialized {
            db.recover_manifest()?;
        }
        tx.commit()?;
        db.run_migrations()?;
        db.seed_defaults_if_empty()?;
        Ok(db)
    }

    fn run_migrations(&mut self) -> Result<()> {
        let mut has_poster_url = false;
        let mut stmt = self.conn.prepare("PRAGMA table_info(assets)")?;
        let cols = stmt.query_map([], |r| r.get::<_, String>(1))?;
        for col in cols {
            if col? == "poster_url" {
                has_poster_url = true;
                break;
            }
        }
        drop(stmt);
        if !has_poster_url {
            self.conn
                .execute("ALTER TABLE assets ADD COLUMN poster_url TEXT", [])?;
        }
        self.migrate_paths_to_relative()?;
        Ok(())
    }

    /// Convert legacy absolute asset/poster paths inside the vault to portable
    /// vault-relative POSIX paths (`assets/<filename>`).
    fn migrate_paths_to_relative(&mut self) -> Result<()> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, file_path, poster_url FROM assets")?;
        let rows: Vec<(String, String, Option<String>)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>>>()?;
        drop(stmt);

        let mut updates: Vec<(String, String, Option<String>)> = Vec::new();
        for (id, file_path, poster_url) in rows {
            let new_fp = self.normalize_to_vault_relative(&file_path);
            let new_poster = poster_url
                .as_deref()
                .map(|p| self.normalize_to_vault_relative(p));
            if new_fp != file_path || new_poster != poster_url {
                updates.push((id, new_fp, new_poster));
            }
        }
        if updates.is_empty() {
            return Ok(());
        }
        let tx = self.conn.transaction()?;
        for (id, fp, poster) in updates {
            tx.execute(
                "UPDATE assets SET file_path = ?1, poster_url = ?2 WHERE id = ?3",
                params![fp, poster, id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn normalize_to_vault_relative(&self, raw: &str) -> String {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("http://")
            || lower.starts_with("https://")
            || lower.starts_with("data:")
            || lower.starts_with("blob:")
            || lower.starts_with("/seed-assets/")
        {
            return trimmed.to_string();
        }
        let path = Path::new(trimmed);
        if !path.is_absolute() {
            return trimmed.replace('\\', "/");
        }
        if let Ok(rel) = path.strip_prefix(&self.vault_dir) {
            return rel.to_string_lossy().replace('\\', "/");
        }
        // Handle vaults that were moved or renamed: if the filename lives in vault_dir/assets,
        // rewrite to portable `assets/<filename>`.
        if let Some(fname) = path.file_name().and_then(|n| n.to_str()) {
            let candidate = self.vault_dir.join("assets").join(fname);
            if candidate.exists() {
                return format!("assets/{fname}");
            }
        }
        trimmed.to_string()
    }

    pub fn resolve_vault_path(&self, raw: &str) -> PathBuf {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return PathBuf::new();
        }
        let path = PathBuf::from(trimmed);
        if !path.is_absolute() {
            return self.vault_dir.join(&path);
        }
        if path.exists() {
            return path;
        }
        if let Some(fname) = path.file_name() {
            let relocated = self.vault_dir.join("assets").join(fname);
            if relocated.exists() {
                return relocated;
            }
        }
        path
    }

    pub fn resolve_vault_path_string(&self, raw: &str) -> String {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("http://")
            || lower.starts_with("https://")
            || lower.starts_with("data:")
            || lower.starts_with("blob:")
            || lower.starts_with("/seed-assets/")
        {
            return trimmed.to_string();
        }
        self.resolve_vault_path(trimmed).to_string_lossy().to_string()
    }

    pub fn resolve_vault_asset_strict(&self, raw: &str) -> std::result::Result<PathBuf, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("Asset has no local file path".to_string());
        }
        let assets_dir = self.vault_dir.join("assets");
        let assets_canon = fs::canonicalize(&assets_dir)
            .map_err(|e| format!("Vault assets directory unavailable: {e}"))?;
        let candidate = self.resolve_vault_path(trimmed);
        let file_canon = fs::canonicalize(&candidate)
            .map_err(|e| format!("Asset file not found on disk: {e}"))?;
        if !file_canon.starts_with(&assets_canon) || !file_canon.is_file() {
            return Err("Access denied: file is outside the active Linen vault assets directory".to_string());
        }
        Ok(file_canon)
    }

    fn seed_defaults_if_empty(&mut self) -> Result<()> {
        self.conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('seed_version', 'empty_v1')",
            [],
        )?;
        self.conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES ('seeded', '1')",
            [],
        )?;

        let theme_exists: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM settings WHERE key = 'theme'",
            [],
            |r| r.get(0),
        )?;
        if theme_exists == 0 {
            self.conn.execute(
                "INSERT INTO settings (key, value) VALUES ('theme', 'dark')",
                [],
            )?;
        }

        Ok(())
    }

    #[cfg(test)]
    fn seed_curated_assets(&mut self) -> Result<()> {
        struct SeedRow<'a> {
            id: &'a str,
            seed_file: &'a str,
            title: &'a str,
            filename: &'a str,
            notes: &'a str,
            url: &'a str,
            dimensions: &'a str,
            size_label: &'a str,
            size_bytes: u64,
            asset_type: &'a str,
            duration: Option<&'a str>,
            imported: &'a str,
            rating: i32,
            folder: &'a str,
            collection_group: &'a str,
            tags: &'a [&'a str],
            colors: &'a [&'a str],
            tone: &'a str,
            height: i32,
            bookmarked: bool,
        }

        let seeds = [
            SeedRow {
                id: "ed_01",
                seed_file: "editorial_01.jpg",
                title: "Curved white atrium",
                filename: "curved-white-atrium.jpg",
                notes: "Sculptural white curved ribbons opening into a crisp cerulean sky.",
                url: "unsplash.com/photos/1518005020951",
                dimensions: "1080×1378",
                size_label: "236 KB",
                size_bytes: 241_669,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/14 11:42",
                rating: 5,
                folder: "Architecture",
                collection_group: "Inspiration",
                tags: &["Editorial", "Architecture", "Minimal"],
                colors: &["#6DB8DF", "#5682AF", "#98CEE7", "#385783", "#253E69", "#0F080F"],
                tone: "blue",
                height: 276,
                bookmarked: true,
            },
            SeedRow {
                id: "ed_02",
                seed_file: "editorial_02.jpg",
                title: "Cantilevered white museum",
                filename: "cantilevered-museum.jpg",
                notes: "Sharp white tiled volume cantilevered above a glazed triangular facade.",
                url: "unsplash.com/photos/1487958449943",
                dimensions: "1080×720",
                size_label: "118 KB",
                size_bytes: 120_778,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/14 10:18",
                rating: 5,
                folder: "Architecture",
                collection_group: "Inspiration",
                tags: &["Editorial", "Architecture", "Modernist"],
                colors: &["#F6F7F9", "#DEE5EB", "#AEBBC6", "#C8D3DE", "#87959F", "#59646A"],
                tone: "concrete",
                height: 166,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_03",
                seed_file: "editorial_03.jpg",
                title: "Arc lamp dining alcove",
                filename: "arc-lamp-alcove.jpg",
                notes: "Sunlit white timber nook with chrome arc lamp, oak table, and sheer linen drapes.",
                url: "unsplash.com/photos/1519710164239",
                dimensions: "1080×1620",
                size_label: "209 KB",
                size_bytes: 213_638,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/13 19:05",
                rating: 5,
                folder: "Photography",
                collection_group: "Inspiration",
                tags: &["Editorial", "Interior", "Minimal"],
                colors: &["#CBCBC9", "#B8B8B2", "#E0E0DF", "#A09E96", "#88887E", "#F4F4F4"],
                tone: "concrete",
                height: 296,
                bookmarked: true,
            },
            SeedRow {
                id: "ed_04",
                seed_file: "editorial_04.jpg",
                title: "Cobalt studio portrait",
                filename: "cobalt-studio-portrait.jpg",
                notes: "Minimalist editorial portrait lit with cool cobalt bounce and warm rim light.",
                url: "unsplash.com/photos/1534528741775",
                dimensions: "1080×1350",
                size_label: "131 KB",
                size_bytes: 134_560,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/13 16:30",
                rating: 5,
                folder: "Fashion",
                collection_group: "Inspiration",
                tags: &["Editorial", "Portrait", "Studio"],
                colors: &["#0E1D3E", "#9DA0E3", "#938AB3", "#242126", "#5370C6", "#C69780"],
                tone: "blue",
                height: 268,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_05",
                seed_file: "editorial_05.jpg",
                title: "Matte black wall lamp",
                filename: "matte-wall-lamp.jpg",
                notes: "Quiet industrial sconce study framed against pale mineral plaster.",
                url: "unsplash.com/photos/1494438639946",
                dimensions: "1080×723",
                size_label: "101 KB",
                size_bytes: 103_380,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/13 14:12",
                rating: 4,
                folder: "Design Files",
                collection_group: "Design Files",
                tags: &["Editorial", "Object", "Minimal"],
                colors: &["#ABB9AD", "#E8E8E6", "#94A499", "#CBD1CC", "#7D8B80", "#687269"],
                tone: "concrete",
                height: 164,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_06",
                seed_file: "editorial_06.jpg",
                title: "Charcoal knit portrait",
                filename: "charcoal-knit-portrait.jpg",
                notes: "Stark low-key studio portrait in heavy charcoal wool against obsidian black.",
                url: "unsplash.com/photos/1506794778202",
                dimensions: "1080×1620",
                size_label: "377 KB",
                size_bytes: 386_398,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/12 21:04",
                rating: 5,
                folder: "Photography",
                collection_group: "Inspiration",
                tags: &["Editorial", "Monochrome", "Portrait"],
                colors: &["#060505", "#262622", "#373833", "#7F533F", "#543523", "#9C6A55"],
                tone: "concrete",
                height: 296,
                bookmarked: true,
            },
            SeedRow {
                id: "ed_07",
                seed_file: "editorial_07.jpg",
                title: "Cathedral coat editorial",
                filename: "cathedral-coat.jpg",
                notes: "Tailored pale wool overcoat photographed before gothic limestone spires.",
                url: "unsplash.com/photos/1539109136881",
                dimensions: "1080×1620",
                size_label: "327 KB",
                size_bytes: 334_493,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/12 18:19",
                rating: 4,
                folder: "Fashion",
                collection_group: "Inspiration",
                tags: &["Editorial", "Fashion", "Outerwear"],
                colors: &["#B8CEE1", "#504235", "#888281", "#9B9A9C", "#D2E3F2", "#7D716A"],
                tone: "blue",
                height: 286,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_08",
                seed_file: "editorial_08.jpg",
                title: "Bauhaus print salon",
                filename: "bauhaus-print-salon.jpg",
                notes: "Minimalist salon pairing a geometric print, brass floor lamp, and sculptural chair.",
                url: "unsplash.com/photos/1586023492125",
                dimensions: "1080×953",
                size_label: "132 KB",
                size_bytes: 135_021,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/12 15:40",
                rating: 5,
                folder: "Architecture",
                collection_group: "Inspiration",
                tags: &["Editorial", "Interior", "Furniture"],
                colors: &["#242421", "#DFE1E3", "#B8B4B0", "#CECCCC", "#695240", "#0C0E0D"],
                tone: "concrete",
                height: 214,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_09",
                seed_file: "editorial_09.jpg",
                title: "Teal sky lookbook",
                filename: "teal-sky-lookbook.jpg",
                notes: "High-contrast outdoor fashion editorial framed against deep cyan sky.",
                url: "unsplash.com/photos/1529139574466",
                dimensions: "1080×1620",
                size_label: "208 KB",
                size_bytes: 212_774,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/11 19:22",
                rating: 4,
                folder: "Fashion",
                collection_group: "Inspiration",
                tags: &["Editorial", "Fashion", "Lookbook"],
                colors: &["#0D0B0C", "#015667", "#251C1E", "#016E7D", "#E20112", "#52221E"],
                tone: "concrete",
                height: 286,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_10",
                seed_file: "editorial_10.jpg",
                title: "Twilight glass pavilion",
                filename: "twilight-pavilion.jpg",
                notes: "Modernist timber-and-glass residence glowing warmly at blue hour.",
                url: "unsplash.com/photos/1600585154340",
                dimensions: "1080×720",
                size_label: "210 KB",
                size_bytes: 215_529,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/11 14:11",
                rating: 5,
                folder: "Architecture",
                collection_group: "Inspiration",
                tags: &["Editorial", "Architecture", "Twilight"],
                colors: &["#20261F", "#373A3E", "#0D0E0F", "#4F586B", "#656F83", "#9FACCD"],
                tone: "concrete",
                height: 166,
                bookmarked: true,
            },
            SeedRow {
                id: "ed_11",
                seed_file: "editorial_11.jpg",
                title: "Hand-thrown stoneware",
                filename: "hand-thrown-stoneware.jpg",
                notes: "Matte glazed ceramic plates stacked on weathered studio oak.",
                url: "unsplash.com/photos/1578749556568",
                dimensions: "1080×720",
                size_label: "151 KB",
                size_bytes: 154_500,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/10 17:55",
                rating: 4,
                folder: "Photography",
                collection_group: "Inspiration",
                tags: &["Editorial", "Still Life", "Ceramic"],
                colors: &["#201F20", "#9D7E6C", "#866858", "#3E3A38", "#FBF7F6", "#B3CAE3"],
                tone: "concrete",
                height: 166,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_12",
                seed_file: "editorial_12.jpg",
                title: "Monochrome steel towers",
                filename: "monochrome-towers.jpg",
                notes: "Dramatic upward perspective of dark glass skyscrapers meeting overcast daylight.",
                url: "unsplash.com/photos/1486406146926",
                dimensions: "1080×720",
                size_label: "190 KB",
                size_bytes: 194_849,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/10 13:04",
                rating: 5,
                folder: "Architecture",
                collection_group: "Inspiration",
                tags: &["Editorial", "Architecture", "Monochrome"],
                colors: &["#E1E9F5", "#0C0F11", "#1F2125", "#39424E", "#6B809B", "#C7D2E1"],
                tone: "concrete",
                height: 170,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_13",
                seed_file: "editorial_13.jpg",
                title: "Suspended linen archive",
                filename: "suspended-linen.jpg",
                notes: "Minimalist hanging garment rail in neutral cotton, sand, and charcoal tones.",
                url: "unsplash.com/photos/1490481651871",
                dimensions: "1080×720",
                size_label: "95 KB",
                size_bytes: 96_787,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/09 16:30",
                rating: 4,
                folder: "Fashion",
                collection_group: "Inspiration",
                tags: &["Editorial", "Fashion", "Textiles"],
                colors: &["#E7E2DD", "#D2CBC5", "#F9F7F3", "#261D21", "#878185", "#B6AEAD"],
                tone: "concrete",
                height: 162,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_14",
                seed_file: "editorial_14.jpg",
                title: "Quiet studio corner",
                filename: "quiet-studio-corner.jpg",
                notes: "Minimalist living room study with soft gray wall, matte black lamp, and greenery.",
                url: "unsplash.com/photos/1513694203232",
                dimensions: "1080×721",
                size_label: "93 KB",
                size_bytes: 94_830,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/09 11:20",
                rating: 4,
                folder: "Architecture",
                collection_group: "Inspiration",
                tags: &["Editorial", "Interior", "Minimal"],
                colors: &["#C9CDCD", "#B1B5B4", "#DBDFE4", "#9D9D9A", "#050C12", "#828481"],
                tone: "concrete",
                height: 168,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_15",
                seed_file: "editorial_15.jpg",
                title: "Warm concrete lounge",
                filename: "warm-concrete-lounge.jpg",
                notes: "Architectural concrete and warm oak lounge illuminated by clerestory glazing.",
                url: "unsplash.com/photos/1618221195710",
                dimensions: "1080×570",
                size_label: "148 KB",
                size_bytes: 151_562,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/08 18:45",
                rating: 5,
                folder: "Architecture",
                collection_group: "Inspiration",
                tags: &["Editorial", "Architecture", "Interior"],
                colors: &["#806A50", "#695540", "#524334", "#B9AD9D", "#CEC6B7", "#28281F"],
                tone: "warm",
                height: 152,
                bookmarked: false,
            },
            SeedRow {
                id: "ed_16",
                seed_file: "editorial_16.jpg",
                title: "Morning reading flatlay",
                filename: "morning-reading.jpg",
                notes: "Overhead editorial still life with open paperback, tortoise frames, and espresso.",
                url: "unsplash.com/photos/1544716278",
                dimensions: "1080×810",
                size_label: "88 KB",
                size_bytes: 90_056,
                asset_type: "JPG",
                duration: None,
                imported: "2026/12/08 09:15",
                rating: 4,
                folder: "Design Files",
                collection_group: "Design Files",
                tags: &["Editorial", "Still Life", "Print"],
                colors: &["#D2CDD2", "#B9AFB0", "#9C8882", "#836D69", "#B2856A", "#9C6D52"],
                tone: "concrete",
                height: 184,
                bookmarked: false,
            },
        ];

        let assets_dir = self.vault_dir.join("assets");
        for (idx, s) in seeds.iter().enumerate() {
            let dest = assets_dir.join(s.seed_file);
            if !dest.exists() {
                if let Some(seed_root) = &self.seed_dir {
                    let src = seed_root.join(s.seed_file);
                    if src.exists() {
                        fs::copy(&src, &dest).ok();
                    }
                }
            }
            let colors_json = serde_json::to_string(s.colors).unwrap_or_else(|_| "[]".into());
            let file_path_str = dest.to_string_lossy().to_string();
            let seed_url = format!("/seed-assets/{}", s.seed_file);

            self.conn.execute(
                "INSERT OR IGNORE INTO assets (
                    id, title, filename, file_path, seed_url, notes, url, dimensions,
                    size_label, size_bytes, asset_type, duration, imported, rating,
                    folder, collection_group, colors_json, tone, height, bookmarked,
                    trashed, sha256, sort_index
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                    ?9, ?10, ?11, ?12, ?13, ?14,
                    ?15, ?16, ?17, ?18, ?19, ?20,
                    0, '', ?21
                )",
                params![
                    s.id,
                    s.title,
                    s.filename,
                    file_path_str,
                    seed_url,
                    s.notes,
                    s.url,
                    s.dimensions,
                    s.size_label,
                    s.size_bytes as i64,
                    s.asset_type,
                    s.duration,
                    s.imported,
                    s.rating,
                    s.folder,
                    s.collection_group,
                    colors_json,
                    s.tone,
                    s.height,
                    if s.bookmarked { 1 } else { 0 },
                    idx as i32
                ],
            )?;

            for tag in s.tags {
                self.conn.execute(
                    "INSERT OR IGNORE INTO asset_tags (asset_id, tag) VALUES (?1, ?2)",
                    params![s.id, tag],
                )?;
            }
        }
        Ok(())
    }

    const ASSET_SELECT: &'static str =
        "SELECT id, title, filename, file_path, seed_url, poster_url, notes, url, dimensions,
                size_label, size_bytes, asset_type, duration, imported, rating,
                folder, collection_group, colors_json, tone, height, bookmarked,
                trashed, sha256
         FROM assets";

    fn decode_asset(&self, row: &rusqlite::Row<'_>) -> Result<Asset> {
        let colors_json: String = row.get(17)?;
        let colors: Vec<String> = serde_json::from_str(&colors_json).unwrap_or_default();
        let raw_file_path: String = row.get(3)?;
        let raw_poster_url: Option<String> = row.get(5)?;
        Ok(Asset {
            id: row.get(0)?,
            title: row.get(1)?,
            filename: row.get(2)?,
            file_path: self.resolve_vault_path_string(&raw_file_path),
            seed_url: row.get(4)?,
            poster_url: raw_poster_url.map(|p| self.resolve_vault_path_string(&p)),
            notes: row.get(6)?,
            url: row.get(7)?,
            dimensions: row.get(8)?,
            size: row.get(9)?,
            size_bytes: row.get::<_, i64>(10)? as u64,
            asset_type: row.get(11)?,
            duration: row.get(12)?,
            imported: row.get(13)?,
            rating: row.get(14)?,
            folder: row.get(15)?,
            collection_group: row.get(16)?,
            tags: Vec::new(),
            colors,
            tone: row.get(18)?,
            height: row.get(19)?,
            bookmarked: row.get::<_, i32>(20)? != 0,
            trashed: row.get::<_, i32>(21)? != 0,
            sha256: row.get(22)?,
        })
    }

    pub(crate) fn asset_by_id(&self, id: &str) -> Result<Option<Asset>> {
        let query = format!("{} WHERE id = ?1", Self::ASSET_SELECT);
        let mut asset = self
            .conn
            .query_row(&query, [id], |row| self.decode_asset(row))
            .optional()?;
        if let Some(asset) = &mut asset {
            asset.tags = self.get_tags_for_asset(&asset.id)?;
        }
        Ok(asset)
    }

    pub fn load_state(&self) -> Result<VaultState> {
        let query = format!("{} ORDER BY sort_index ASC, imported DESC", Self::ASSET_SELECT);
        let mut stmt = self.conn.prepare(&query)?;
        let asset_rows = stmt.query_map([], |row| self.decode_asset(row))?;

        let mut assets = Vec::new();
        for a in asset_rows {
            assets.push(a?);
        }
        drop(stmt);

        let mut tag_stmt = self
            .conn
            .prepare("SELECT asset_id, tag FROM asset_tags ORDER BY rowid ASC")?;
        let mut tags_by_asset: HashMap<String, Vec<String>> = HashMap::new();
        let tag_rows = tag_stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in tag_rows {
            let (asset_id, tag) = row?;
            tags_by_asset.entry(asset_id).or_default().push(tag);
        }
        drop(tag_stmt);

        for asset in &mut assets {
            asset.tags = tags_by_asset.remove(&asset.id).unwrap_or_default();
        }

        let mut cstmt = self.conn.prepare(
            "SELECT id, name, parent, icon, sort_order FROM collections ORDER BY sort_order ASC, name ASC",
        )?;
        let collections: Vec<Collection> = cstmt
            .query_map([], |row| {
                Ok(Collection {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    parent: row.get(2)?,
                    icon: row.get(3)?,
                    sort_order: row.get(4)?,
                })
            })?
            .collect::<Result<Vec<_>>>()?;

        let theme: String = self
            .conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'theme'",
                [],
                |r| r.get(0),
            )
            .unwrap_or_else(|_| "dark".into());

        let vault_path_str = self.vault_dir.to_string_lossy().to_string();

        let total_assets = assets.iter().filter(|a| !a.trashed).count();

        Ok(VaultState {
            assets,
            collections,
            sync: SyncInfo {
                vault_path: vault_path_str,
                vault_session: self.vault_session.clone(),
                last_synced_label: self.manifest_status()?,
                total_assets,
            },
            theme,
            recovery_notice: None,
        })
    }

    fn get_tags_for_asset(&self, asset_id: &str) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT tag FROM asset_tags WHERE asset_id = ?1 ORDER BY rowid ASC")?;
        let rows = stmt.query_map([asset_id], |r| r.get(0))?;
        rows.collect()
    }

    pub fn import_file(
        &mut self,
        src_path: &Path,
        folder: &str,
    ) -> std::result::Result<(Asset, bool), String> {
        if !src_path.exists() {
            return Err(format!("File not found: {}", src_path.display()));
        }

        let bytes = fs::read(src_path).map_err(|e| format!("Failed reading file: {e}"))?;
        let orig_name = src_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("asset.bin")
            .to_string();
        let ext = src_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("FILE")
            .to_uppercase();
        let stem = src_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .replace(['-', '_'], " ");
        let title = capitalize_first(&stem);

        self.import_bytes(ImportBytesRequest {
            bytes: &bytes,
            orig_name: &orig_name,
            ext_upper: &ext,
            custom_title: Some(&title),
            custom_notes: None,
            source_url: None,
            poster_bytes: None,
            folder,
            extra_tags: &[],
            width_hint: None,
            height_hint: None,
            duration_hint: None,
        })
    }

    pub fn import_bytes(
        &mut self,
        req: ImportBytesRequest<'_>,
    ) -> std::result::Result<(Asset, bool), String> {
        let size_bytes = req.bytes.len() as u64;
        let mut hasher = Sha256::new();
        hasher.update(req.bytes);
        let sha256 = format!("{:x}", hasher.finalize());

        // Duplicate guard: check non-trashed SHA-256 or identical source_url
        let existing_id = self.conn.query_row(
            "SELECT id FROM assets WHERE trashed = 0 AND (sha256 = ?1 OR (?2 != '' AND url = ?2)) LIMIT 1",
            params![sha256, req.source_url.unwrap_or("").trim()],
            |r| r.get::<_, String>(0),
        ).optional().map_err(|e| format!("Could not check for duplicates: {e}"))?;
        if let Some(id) = existing_id {
            let existing = self
                .asset_by_id(&id)
                .map_err(|e| format!("Could not read duplicate: {e}"))?
                .ok_or_else(|| format!("Duplicate asset {id} disappeared during import"))?;
            return Ok((existing, true));
        }

        let safe_name: String = req
            .orig_name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                    c
                } else {
                    '-'
                }
            })
            .collect();
        let safe_name = if safe_name.is_empty() {
            format!("capture.{}", req.ext_upper.to_lowercase())
        } else {
            safe_name
        };

        let id = format!("asset_{}", Uuid::new_v4().simple());
        // Keep the full original filename in metadata, even for long source names.
        let stored_name = if id.len() + 1 + safe_name.len() <= 255 {
            format!("{id}_{safe_name}")
        } else {
            let ext = Path::new(&safe_name).extension().and_then(|s| s.to_str()).unwrap_or("bin");
            format!("{id}.{ext:.32}")
        };
        let assets_dir = self.vault_dir.join("assets");
        let dest_path = assets_dir.join(&stored_name);
        write_new_asset(&dest_path, req.bytes)
            .map_err(|e| format!("Failed saving asset into vault: {e}"))?;

        let mut persisted_poster_path: Option<PathBuf> = None;
        let mut poster_url_rel: Option<String> = None;
        let mut analysis = if let Some(pbytes) = req.poster_bytes {
            let p_ext = detect_image_ext(pbytes);
            let poster_filename = format!("{id}.poster.{p_ext}");
            let poster_path = assets_dir.join(&poster_filename);
            if write_new_asset(&poster_path, pbytes).is_ok() {
                let a = analyze_image_file(&poster_path, &p_ext.to_ascii_uppercase());
                poster_url_rel = Some(format!("assets/{poster_filename}"));
                persisted_poster_path = Some(poster_path);
                a
            } else {
                analyze_image_file(&dest_path, req.ext_upper)
            }
        } else {
            analyze_image_file(&dest_path, req.ext_upper)
        };

        let is_video = matches!(req.ext_upper, "MP4" | "MOV" | "WEBM");
        if let (Some(w), Some(h)) = (req.width_hint, req.height_hint) {
            if w > 0 && h > 0 && (is_video || !analysis.dimensions.contains('×')) {
                analysis.dimensions = format!("{w}×{h}");
                let aspect = h as f32 / w as f32;
                analysis.card_height = ((200.0 * aspect).round() as i32).clamp(146, 316);
            }
        }

        let stem = Path::new(&safe_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .replace(['-', '_'], " ");
        let title = req
            .custom_title
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| capitalize_first(&stem));
        let notes = req.custom_notes.unwrap_or("").trim().to_string();
        let url_str = req.source_url.unwrap_or("").trim().to_string();
        let duration: Option<String> = req
            .duration_hint
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| if is_video { Some("VIDEO".into()) } else { None });

        let imported = Local::now().format("%Y/%m/%d %H:%M").to_string();
        let size_label = format_bytes(size_bytes);
        let colors_json =
            serde_json::to_string(&analysis.colors).unwrap_or_else(|_| "[]".into());
        let file_path_rel = format!("assets/{stored_name}");
        let file_path_abs = dest_path.to_string_lossy().to_string();
        let poster_url_abs = persisted_poster_path
            .as_ref()
            .map(|p| p.to_string_lossy().to_string());
        let min_sort: i32 = self
            .conn
            .query_row("SELECT COALESCE(MIN(sort_index), 0) - 1 FROM assets", [], |r| r.get(0))
            .unwrap_or(-1);

        let group: String = if req.folder.is_empty() {
            String::new()
        } else {
            self.conn
                .query_row(
                    "SELECT COALESCE(parent, name) FROM collections WHERE name = ?1 OR id = ?1",
                    params![req.folder],
                    |r| r.get::<_, String>(0),
                )
                .unwrap_or_else(|_| req.folder.to_string())
        };

        let mut tags = Vec::new();
        for raw_tag in std::iter::once(req.folder).chain(req.extra_tags.iter().map(String::as_str))
        {
            let clean = raw_tag.trim();
            if !clean.is_empty() && !tags.iter().any(|t: &String| t.eq_ignore_ascii_case(clean)) {
                tags.push(clean.to_owned());
            }
        }

        let insert = || -> Result<()> {
            let tx = self.conn.unchecked_transaction()?;
            tx.execute(
                "INSERT INTO assets (
                    id, title, filename, file_path, seed_url, poster_url, notes, url, dimensions,
                    size_label, size_bytes, asset_type, duration, imported, rating,
                    folder, collection_group, colors_json, tone, height, bookmarked,
                    trashed, sha256, sort_index
                ) VALUES (
                    ?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, ?8,
                    ?9, ?10, ?11, ?12, ?13, 4,
                    ?14, ?15, ?16, ?17, ?18, 0,
                    0, ?19, ?20
                )",
                params![
                    id,
                    title,
                    safe_name,
                    file_path_rel,
                    poster_url_rel,
                    notes,
                    url_str,
                    analysis.dimensions,
                    size_label,
                    size_bytes as i64,
                    req.ext_upper,
                    duration,
                    imported,
                    req.folder,
                    group,
                    colors_json,
                    analysis.tone,
                    analysis.card_height,
                    sha256,
                    min_sort
                ],
            )?;
            for tag in &tags {
                tx.execute(
                    "INSERT INTO asset_tags (asset_id, tag) VALUES (?1, ?2)",
                    params![id, tag],
                )?;
            }
            tx.commit()
        };
        if let Err(error) = insert() {
            let mut message = format!("DB insert failed: {error}");
            for path in std::iter::once(&dest_path).chain(persisted_poster_path.iter()) {
                if let Err(err) = fs::remove_file(path) {
                    message.push_str(&format!("; could not remove {}: {err}", path.display()));
                }
            }
            return Err(message);
        }

        Ok((
            Asset {
                id,
                title,
                filename: safe_name,
                file_path: file_path_abs,
                seed_url: None,
                poster_url: poster_url_abs,
                notes,
                url: url_str,
                dimensions: analysis.dimensions,
                size: size_label,
                size_bytes,
                asset_type: req.ext_upper.to_string(),
                duration,
                imported,
                rating: 4,
                folder: req.folder.to_string(),
                collection_group: group,
                tags,
                colors: analysis.colors,
                tone: analysis.tone,
                height: analysis.card_height,
                bookmarked: false,
                trashed: false,
                sha256,
            },
            false,
        ))
    }

    pub fn update_asset(&mut self, payload: &AssetUpdatePayload) -> Result<()> {
        self.update_assets(std::slice::from_ref(payload))
    }

    pub fn update_assets(&mut self, changes: &[AssetUpdatePayload]) -> Result<()> {
        let tx = self.conn.transaction()?;
        let mut update = tx.prepare(
            "UPDATE assets SET
                title = COALESCE(:title, title),
                notes = COALESCE(:notes, notes),
                url = COALESCE(:url, url),
                dimensions = COALESCE(:dimensions, dimensions),
                duration = CASE WHEN :duration IS NULL THEN duration ELSE NULLIF(:duration, '') END,
                rating = COALESCE(:rating, rating),
                folder = COALESCE(:folder, folder),
                collection_group = CASE
                    WHEN :group_name IS NOT NULL THEN :group_name
                    WHEN :folder IS NULL THEN collection_group
                    WHEN :folder = '' THEN ''
                    ELSE COALESCE((SELECT COALESCE(parent, name) FROM collections
                                   WHERE name = :folder OR id = :folder), :folder)
                END,
                bookmarked = COALESCE(:bookmarked, bookmarked),
                trashed = COALESCE(:trashed, trashed)
             WHERE id = :id",
        )?;
        for change in changes {
            let updated = update.execute(rusqlite::named_params! {
                ":id": change.id,
                ":title": change.title,
                ":notes": change.notes,
                ":url": change.url,
                ":dimensions": change.dimensions,
                ":duration": change.duration.as_deref().map(str::trim),
                ":rating": change.rating.map(|rating| rating.clamp(0, 5)),
                ":folder": change.folder,
                ":group_name": change.collection_group,
                ":bookmarked": change.bookmarked,
                ":trashed": change.trashed,
            })?;
            if updated != 1 {
                return Err(rusqlite::Error::StatementChangedRows(updated));
            }
        }
        drop(update);
        tx.commit()
    }

    pub fn add_tag(&mut self, asset_id: &str, tag: &str) -> Result<Vec<String>> {
        let clean = tag.trim().trim_start_matches('#');
        if !clean.is_empty() {
            self.conn.execute(
                "INSERT OR IGNORE INTO asset_tags (asset_id, tag) VALUES (?1, ?2)",
                params![asset_id, clean],
            )?;
        }
        self.get_tags_for_asset(asset_id)
    }

    pub fn remove_tag(&mut self, asset_id: &str, tag: &str) -> Result<Vec<String>> {
        self.conn.execute(
            "DELETE FROM asset_tags WHERE asset_id = ?1 AND tag = ?2",
            params![asset_id, tag],
        )?;
        self.get_tags_for_asset(asset_id)
    }

    pub fn create_collection(
        &mut self,
        name: &str,
        parent: Option<String>,
        icon: Option<String>,
    ) -> std::result::Result<Collection, String> {
        let clean = name.trim();
        if clean.is_empty() {
            return Err("Collection name cannot be empty".into());
        }
        let id = clean.to_string();
        let next_order: i32 = self
            .conn
            .query_row("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM collections", [], |r| r.get(0))
            .unwrap_or(10);
        let icon_name = icon.unwrap_or_else(|| "cube".into());
        self.conn
            .execute(
                "INSERT INTO collections (id, name, parent, icon, sort_order) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, clean, parent, icon_name, next_order],
            )
            .map_err(|e| format!("Failed creating collection: {e}"))?;
        Ok(Collection {
            id,
            name: clean.to_string(),
            parent,
            icon: icon_name,
            sort_order: next_order,
        })
    }

    pub fn rename_collection(&mut self, old_id: &str, new_name: &str) -> Result<Collection> {
        let clean = new_name.trim();
        let tx = self.conn.unchecked_transaction()?;
        let (parent, icon, sort_order): (Option<String>, String, i32) = tx.query_row(
            "SELECT parent, icon, sort_order FROM collections WHERE id = ?1 OR name = ?1",
            params![old_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;

        if clean.is_empty() || clean == old_id {
            return Ok(Collection {
                id: old_id.to_string(),
                name: old_id.to_string(),
                parent,
                icon,
                sort_order,
            });
        }

        tx.execute(
            "UPDATE collections SET id = ?1, name = ?1 WHERE id = ?2 OR name = ?2",
            params![clean, old_id],
        )?;
        tx.execute(
            "UPDATE collections SET parent = ?1 WHERE parent = ?2",
            params![clean, old_id],
        )?;
        tx.execute(
            "UPDATE assets SET folder = ?1 WHERE folder = ?2",
            params![clean, old_id],
        )?;
        tx.execute(
            "UPDATE assets SET collection_group = ?1 WHERE collection_group = ?2",
            params![clean, old_id],
        )?;
        tx.commit()?;

        Ok(Collection {
            id: clean.to_string(),
            name: clean.to_string(),
            parent,
            icon,
            sort_order,
        })
    }

    pub fn update_collection_icon(&mut self, id: &str, new_icon: &str) -> Result<Collection> {
        let clean_icon = new_icon.trim();
        let final_icon = if clean_icon.is_empty() { "folder" } else { clean_icon };
        self.conn.execute(
            "UPDATE collections SET icon = ?1 WHERE id = ?2 OR name = ?2",
            params![final_icon, id],
        )?;
        self.conn.query_row(
            "SELECT id, name, parent, icon, sort_order FROM collections WHERE id = ?1 OR name = ?1",
            params![id],
            |r| {
                Ok(Collection {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    parent: r.get(2)?,
                    icon: r.get(3)?,
                    sort_order: r.get(4)?,
                })
            },
        )
    }

    pub fn delete_collection(&mut self, id: &str) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        let mut to_delete: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut stack: Vec<String> = vec![id.to_string()];

        while let Some(current) = stack.pop() {
            if !seen.insert(current.clone()) {
                continue;
            }
            to_delete.push(current.clone());
            let mut stmt = tx.prepare("SELECT id FROM collections WHERE parent = ?1")?;
            let children: Vec<String> = stmt
                .query_map([&current], |r| r.get(0))?
                .collect::<Result<Vec<_>>>()?;
            drop(stmt);
            for child in children {
                if !seen.contains(&child) {
                    stack.push(child);
                }
            }
        }

        for cid in &to_delete {
            tx.execute(
                "UPDATE assets SET folder = '', collection_group = '' WHERE folder = ?1 OR collection_group = ?1",
                params![cid],
            )?;
            tx.execute(
                "DELETE FROM collections WHERE id = ?1 OR name = ?1",
                params![cid],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    pub fn reorder_collections(&mut self, ordered_ids: &[String]) -> Result<()> {
        let tx = self.conn.unchecked_transaction()?;
        for (idx, id) in ordered_ids.iter().enumerate() {
            tx.execute(
                "UPDATE collections SET sort_order = ?1 WHERE id = ?2 OR name = ?2",
                params![(idx + 1) as i32, id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn delete_asset_permanently(&mut self, asset_id: &str) -> Result<DeleteResult> {
        self.delete_assets_permanently(&[asset_id.to_owned()])
    }

    pub fn delete_assets_permanently(&mut self, asset_ids: &[String]) -> Result<DeleteResult> {
        let tx = self.conn.unchecked_transaction()?;
        let mut delete =
            tx.prepare("DELETE FROM assets WHERE id = ?1 RETURNING file_path, poster_url")?;
        let mut rows = Vec::with_capacity(asset_ids.len());
        for id in asset_ids {
            if let Some(paths) = delete
                .query_row([id], |row| Ok((row.get(0)?, row.get(1)?)))
                .optional()?
            {
                rows.push(paths);
            }
        }
        drop(delete);
        self.finish_deletion(tx, rows)
    }

    pub fn empty_trash(&mut self) -> Result<DeleteResult> {
        let tx = self.conn.unchecked_transaction()?;
        let mut delete =
            tx.prepare("DELETE FROM assets WHERE trashed = 1 RETURNING file_path, poster_url")?;
        let rows = delete
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<Vec<_>>>()?;
        drop(delete);
        self.finish_deletion(tx, rows)
    }

    fn finish_deletion(
        &self,
        tx: rusqlite::Transaction<'_>,
        rows: Vec<(String, Option<String>)>,
    ) -> Result<DeleteResult> {
        let deleted = rows.len();
        let mut files = HashSet::new();
        for (path, poster) in rows {
            files.insert(path);
            files.extend(poster);
        }
        // A restored vault can contain multiple references to one file.
        if !files.is_empty() {
            let mut remaining = tx.prepare("SELECT file_path, poster_url FROM assets")?;
            let mut refs = remaining.query([])?;
            while let Some(row) = refs.next()? {
                files.remove(&row.get::<_, String>(0)?);
                if let Some(poster) = row.get::<_, Option<String>>(1)? {
                    files.remove(&poster);
                }
            }
        }
        // Filesystem changes cannot be rolled back if the SQLite commit fails.
        tx.commit()?;
        let mut cleanup_errors = Vec::new();
        for raw_path in files {
            if raw_path.is_empty() || raw_path.contains("://") || raw_path.starts_with("data:") {
                continue;
            }
            let candidate = self.resolve_vault_path(&raw_path);
            if matches!(candidate.try_exists(), Ok(false)) {
                continue;
            }
            match self.resolve_vault_asset_strict(&raw_path) {
                Ok(file) => {
                    if let Err(error) = fs::remove_file(&file) {
                        cleanup_errors.push(format!("{}: {error}", candidate.display()));
                    }
                }
                Err(error) => cleanup_errors.push(format!("{raw_path}: {error}")),
            }
        }
        Ok(DeleteResult {
            deleted,
            cleanup_errors,
        })
    }

    pub fn set_theme(&mut self, theme: &str) -> Result<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('theme', ?1)",
            params![theme],
        )?;
        Ok(())
    }

    pub fn get_asset_path(&self, asset_id: &str) -> Option<PathBuf> {
        let raw: String = self
            .conn
            .query_row(
                "SELECT file_path FROM assets WHERE id = ?1",
                params![asset_id],
                |r| r.get(0),
            )
            .ok()?;
        self.resolve_vault_asset_strict(&raw).ok()
    }
}

fn write_new_asset(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = fs::File::create_new(path)?;
    if let Err(error) = file.write_all(bytes) {
        let _ = fs::remove_file(path);
        return Err(error);
    }
    Ok(())
}

fn detect_image_ext(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "jpg"
    } else if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "png"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else {
        "webp"
    }
}

fn capitalize_first(input: &str) -> String {
    let mut chars = input.chars();
    match chars.next() {
        None => "Untitled".into(),
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

pub fn default_fallback_vault_dir() -> PathBuf {
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        return home.join("Linen Vault");
    }
    PathBuf::from("./Linen Vault")
}

pub fn default_vault_dir() -> PathBuf {
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        let config_file = home.join(".linen-vault-path");
        if let Ok(saved) = fs::read_to_string(&config_file) {
            let trimmed = saved.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
        return home.join("Linen Vault");
    }
    PathBuf::from("./Linen Vault")
}

pub fn save_active_vault_dir(dir: &Path) -> Result<(), String> {
    let home = std::env::var_os("HOME").map(PathBuf::from).ok_or("Home folder unavailable")?;
    let path = dir.to_str().ok_or("Vault folder path must be valid UTF-8")?;
    manifest::write_atomic(&home.join(".linen-vault-path"), path.as_bytes())
        .map_err(|e| format!("Cannot save vault preference: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn batch_changes_roll_back_before_any_files_are_removed() {
        let tmp = env::temp_dir().join(format!("linen_batch_{}", Uuid::new_v4()));
        let mut db = VaultDb::open(tmp.clone(), None).unwrap();
        let source = tmp.join("sample.svg");
        fs::write(&source, b"first").unwrap();
        let (a, _) = db.import_file(&source, "").unwrap();
        fs::write(&source, b"second").unwrap();
        let (b, _) = db.import_file(&source, "").unwrap();
        let change = |id: &str| -> AssetUpdatePayload {
            serde_json::from_value(serde_json::json!({
                "id": id, "folder": "New", "trashed": true
            }))
            .unwrap()
        };
        assert!(db
            .update_assets(&[change(&a.id), change("missing")])
            .is_err());
        let state = db.load_state().unwrap();
        assert!(state
            .assets
            .iter()
            .all(|a| a.folder.is_empty() && !a.trashed));

        db.update_assets(&[change(&a.id), change(&b.id)]).unwrap();
        let state = db.load_state().unwrap();
        assert!(state.assets.iter().all(|a| a.folder == "New" && a.trashed));
        db.conn
            .execute_batch(
                "CREATE TRIGGER fail_second BEFORE DELETE ON assets
             WHEN (SELECT count(*) FROM assets) = 1
             BEGIN SELECT RAISE(ABORT, 'simulated failure'); END;",
            )
            .unwrap();
        let ids = [a.id.clone(), b.id.clone()];
        assert!(db.delete_assets_permanently(&ids).is_err());
        assert!(db.empty_trash().is_err());
        assert_eq!(db.load_state().unwrap().assets.len(), 2);
        assert!(Path::new(&a.file_path).is_file());
        assert!(Path::new(&b.file_path).is_file());

        db.conn.execute_batch("DROP TRIGGER fail_second").unwrap();
        let result = db.delete_assets_permanently(&ids).unwrap();
        assert_eq!(result.deleted, 2);
        assert!(result.cleanup_errors.is_empty());
        assert!(!Path::new(&a.file_path).exists());
        assert!(!Path::new(&b.file_path).exists());
        assert_eq!(db.delete_assets_permanently(&ids).unwrap().deleted, 0);
        fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn deletion_preserves_shared_files_and_reports_cleanup_failures() {
        let tmp = env::temp_dir().join(format!("linen_cleanup_{}", Uuid::new_v4()));
        let mut db = VaultDb::open(tmp.clone(), None).unwrap();
        let source = tmp.join("sample.svg");
        fs::write(&source, b"first").unwrap();
        let (a, _) = db.import_file(&source, "").unwrap();
        fs::write(&source, b"second").unwrap();
        let (b, _) = db.import_file(&source, "").unwrap();
        db.conn
            .execute(
                "UPDATE assets SET poster_url = (SELECT file_path FROM assets WHERE id = ?1)
             WHERE id = ?2",
                params![a.id, b.id],
            )
            .unwrap();
        db.delete_asset_permanently(&a.id).unwrap();
        assert!(Path::new(&a.file_path).exists());
        db.conn
            .execute(
                "UPDATE assets SET file_path = 'sample.svg', trashed = 1 WHERE id = ?1",
                [&b.id],
            )
            .unwrap();
        let result = db.empty_trash().unwrap();
        assert_eq!(result.deleted, 1);
        assert_eq!(result.cleanup_errors.len(), 1);
        assert!(source.exists());
        assert!(!Path::new(&a.file_path).exists());
        assert!(db.load_state().unwrap().assets.is_empty());
        fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn failed_tag_insert_rolls_back_the_whole_import() {
        let tmp = env::temp_dir().join(format!("linen_tags_{}", Uuid::new_v4()));
        let mut db = VaultDb::open(tmp.clone(), None).unwrap();
        let source = tmp.join("sample.svg");
        fs::write(&source, b"sample").unwrap();
        db.conn
            .execute_batch(
                "CREATE TRIGGER fail_tag BEFORE INSERT ON asset_tags
             BEGIN SELECT RAISE(ABORT, 'simulated failure'); END;",
            )
            .unwrap();
        assert!(db.import_file(&source, "Tags").is_err());
        assert!(db.load_state().unwrap().assets.is_empty());
        assert_eq!(fs::read_dir(tmp.join("assets")).unwrap().count(), 0);
        db.conn.execute_batch("DROP TRIGGER fail_tag").unwrap();
        let (asset, duplicate) = db.import_file(&source, "Tags").unwrap();
        assert!(!duplicate);
        assert_eq!(asset.tags, ["Tags"]);
        fs::remove_dir_all(tmp).unwrap();
    }

    #[test]
    fn seeds_and_persists_tags_and_updates() {
        let tmp = env::temp_dir().join(format!("linen_test_{}", Uuid::new_v4()));
        let mut db = VaultDb::open(tmp.clone(), None).expect("open db");
        let empty = db.load_state().expect("load empty state");
        assert!(empty.assets.is_empty());
        assert!(empty.collections.is_empty());

        db.create_collection("Inspiration", None, Some("lightbulb".into()))
            .expect("seed inspiration");
        db.seed_curated_assets().expect("seed test fixtures");
        let state = db.load_state().expect("load state");
        assert_eq!(state.assets.len(), 16);
        assert_eq!(state.collections.len(), 1);

        let tags = db.add_tag("ed_01", "#Minimalist").expect("add tag");
        assert!(tags.contains(&"Minimalist".to_string()));

        let tags_after = db.remove_tag("ed_01", "Minimalist").expect("remove tag");
        assert!(!tags_after.contains(&"Minimalist".to_string()));

        db.update_asset(&AssetUpdatePayload {
            id: "ed_01".into(),
            title: Some("Updated Atrium".into()),
            notes: None,
            url: None,
            dimensions: Some("1920×1080".into()),
            duration: Some("0:42".into()),
            rating: Some(5),
            folder: None,
            collection_group: None,
            bookmarked: Some(false),
            trashed: None,
        })
        .expect("update asset");

        let refreshed = db.load_state().expect("reload");
        let target = refreshed.assets.iter().find(|a| a.id == "ed_01").unwrap();
        assert_eq!(target.title, "Updated Atrium");
        assert_eq!(target.dimensions, "1920×1080");
        assert_eq!(target.duration.as_deref(), Some("0:42"));
        assert_eq!(target.rating, 5);
        assert!(!target.bookmarked);

        // Verify rename, reorder, recursive delete collection, and trash empty
        assert!(db.create_collection("   ", None, None).is_err());
        let created = db
            .create_collection("Moodboards", Some("Inspiration".into()), None)
            .expect("create collection");
        assert_eq!(created.name, "Moodboards");
        assert!(db.create_collection("Moodboards", None, None).is_err());

        let renamed = db
            .rename_collection("Moodboards", "Editorial Boards")
            .expect("rename collection");
        assert_eq!(renamed.name, "Editorial Boards");

        db.create_collection("Nested L2", Some("Editorial Boards".into()), None)
            .expect("create nested l2");
        db.create_collection("Nested L3", Some("Nested L2".into()), None)
            .expect("create nested l3");

        db.update_asset(&AssetUpdatePayload {
            id: "ed_01".into(),
            title: None,
            notes: None,
            url: None,
            dimensions: None,
            duration: None,
            rating: None,
            folder: Some("Nested L3".into()),
            collection_group: None,
            bookmarked: None,
            trashed: None,
        })
        .expect("move to nested collection");

        db.delete_collection("Editorial Boards")
            .expect("delete collection recursively");
        let after_del = db.load_state().expect("reload after delete");
        assert!(!after_del.collections.iter().any(|c| c.id == "Nested L2" || c.id == "Nested L3"));
        let moved = after_del.assets.iter().find(|a| a.id == "ed_01").unwrap();
        assert_eq!(moved.folder, "");

        db.update_asset(&AssetUpdatePayload {
            id: "ed_02".into(),
            title: None,
            notes: None,
            url: None,
            dimensions: None,
            duration: None,
            rating: None,
            folder: None,
            collection_group: None,
            bookmarked: None,
            trashed: Some(true),
        })
        .expect("trash asset");
        let emptied = db.empty_trash().expect("empty trash");
        assert_eq!(emptied.deleted, 1);

        db.write_sync_manifest().expect("write manifest");
        assert!(tmp.join("linen-vault.json").exists());

        fs::remove_dir_all(tmp).ok();
    }

    #[test]
    fn persists_poster_deletes_seeded_files_and_does_not_reseed() {
        let tmp = env::temp_dir().join(format!("linen_test_seed_{}", Uuid::new_v4()));
        let mut db = VaultDb::open(tmp.clone(), None).expect("open db");
        assert!(db.load_state().expect("load initial").assets.is_empty());
        assert!(db.load_state().expect("load initial").collections.is_empty());
        db.seed_curated_assets().expect("seed test fixtures");

        // Import video bytes with poster + hints
        let (vid, dup) = db
            .import_bytes(ImportBytesRequest {
                bytes: b"fake-mp4-bytes",
                // This source name used to collide with the generated poster.
                orig_name: "poster.jpg",
                ext_upper: "MP4",
                custom_title: Some("Motion Clip"),
                custom_notes: None,
                source_url: Some("https://example.com/clip"),
                poster_bytes: Some(&[0xFF, 0xD8, 0xFF, 0xE0]),
                folder: "Motion Clips",
                extra_tags: &["Loop".into()],
                width_hint: Some(1080),
                height_hint: Some(1920),
                duration_hint: Some("0:12"),
            })
            .expect("import video");
        assert!(!dup);
        assert_eq!(vid.dimensions, "1080×1920");
        assert_eq!(vid.duration.as_deref(), Some("0:12"));
        assert!(vid.tags.contains(&"Motion Clips".to_string()));
        assert!(vid.tags.contains(&"Loop".to_string()));
        let poster_path = PathBuf::from(vid.poster_url.as_ref().expect("poster persisted"));
        assert!(poster_path.exists());
        assert_eq!(fs::read(&poster_path).unwrap(), [0xFF, 0xD8, 0xFF, 0xE0]);
        assert_eq!(fs::read(&vid.file_path).unwrap(), b"fake-mp4-bytes");
        assert!(write_new_asset(&poster_path, b"replacement").is_err());
        assert_eq!(fs::read(&poster_path).unwrap(), [0xFF, 0xD8, 0xFF, 0xE0]);

        // Permanent delete removes both media and poster file
        db.delete_asset_permanently(&vid.id).expect("delete video");
        assert!(!PathBuf::from(&vid.file_path).exists());
        assert!(!poster_path.exists());

        // Local import_file deduplicates by sha256 and sets VIDEO duration
        let sample_video = tmp.join("local-demo.mp4");
        fs::write(&sample_video, b"local-video-payload").expect("write sample video");
        let (first_local, first_duplicate) = db
            .import_file(&sample_video, "Motion Clips")
            .expect("import local");
        assert!(!first_duplicate);
        assert_eq!(first_local.duration.as_deref(), Some("VIDEO"));
        assert!(first_local.tags.contains(&"Motion Clips".to_string()));
        let (second_local, second_duplicate) = db
            .import_file(&sample_video, "Motion Clips")
            .expect("dedup local");
        assert!(second_duplicate);
        assert_eq!(first_local.id, second_local.id);
        assert_eq!(first_local.tags, second_local.tags);

        // Delete a seeded asset whose copied file lives inside vault_dir/assets
        let seeded_copy = tmp.join("assets").join("editorial_01.jpg");
        fs::write(&seeded_copy, b"fake-seed-jpg").expect("write fake seed copy");
        db.delete_asset_permanently("ed_01").expect("delete seeded");
        assert!(!seeded_copy.exists());

        // Delete all remaining assets and reopen: must NOT re-seed
        let ids: Vec<String> = db
            .load_state()
            .expect("load")
            .assets
            .into_iter()
            .map(|a| a.id)
            .collect();
        for id in ids {
            db.delete_asset_permanently(&id).expect("delete all");
        }
        drop(db);

        let reopened = VaultDb::open(tmp.clone(), None).expect("reopen");
        assert!(reopened.load_state().expect("load reopened").assets.is_empty());

        fs::remove_dir_all(tmp).ok();
    }

    #[test]
    fn stores_relative_paths_and_survives_vault_relocation() {
        let orig = env::temp_dir().join(format!("linen_reloc_orig_{}", Uuid::new_v4()));
        let moved = env::temp_dir().join(format!("linen_reloc_moved_{}", Uuid::new_v4()));
        let mut db = VaultDb::open(orig.clone(), None).expect("open orig");
        let (asset, dup) = db
            .import_bytes(ImportBytesRequest {
                bytes: b"portable-asset-bytes",
                orig_name: "sample.png",
                ext_upper: "PNG",
                custom_title: Some("Portable"),
                custom_notes: None,
                source_url: None,
                poster_bytes: None,
                folder: "",
                extra_tags: &[],
                width_hint: Some(100),
                height_hint: Some(100),
                duration_hint: None,
            })
            .expect("import");
        assert!(!dup);

        // SQLite must persist a vault-relative path (`assets/...`)
        let stored: String = db
            .conn
            .query_row(
                "SELECT file_path FROM assets WHERE id = ?1",
                params![asset.id],
                |r| r.get(0),
            )
            .expect("select file_path");
        assert!(stored.starts_with("assets/"), "expected relative path, got: {stored}");

        // Manifest must also persist vault-relative paths
        db.write_sync_manifest().expect("write manifest");
        let manifest = fs::read_to_string(orig.join("linen-vault.json")).expect("read manifest");
        assert!(manifest.contains(&stored));
        assert!(!manifest.contains(&orig.join("assets").to_string_lossy().to_string()));
        drop(db);

        // Move the entire vault folder to a brand-new location
        fs::rename(&orig, &moved).expect("rename vault dir");

        let reopened = VaultDb::open(moved.clone(), None).expect("open moved vault");
        let state = reopened.load_state().expect("load moved state");
        assert_eq!(state.assets.len(), 1);
        let resolved = PathBuf::from(&state.assets[0].file_path);
        assert!(resolved.starts_with(moved.join("assets")));
        assert!(resolved.exists());
        assert!(reopened.get_asset_path(&asset.id).is_some());

        fs::remove_dir_all(moved).ok();
    }
}
