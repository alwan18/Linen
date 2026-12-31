use crate::db::{save_active_vault_dir, DeleteResult, ImportBytesRequest, VaultDb};
use crate::ingest::{curl_download_bytes, is_safe_public_http_url, resolve_media_url};
use crate::models::{Asset, AssetUpdatePayload, Collection, McpConfigInfo, SyncInfo, VaultState};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

const MAX_CLIPBOARD_DECODED_BYTES: usize = 40 * 1024 * 1024;
const BLOCKED_OPEN_EXTENSIONS: &[&str] = &[
    "app",
    "command",
    "workflow",
    "scpt",
    "scptd",
    "applescript",
    "sh",
    "bash",
    "zsh",
    "csh",
    "pkg",
    "mpkg",
    "dmg",
    "action",
    "terminal",
    "tool",
    "exec",
    "bin",
    "jar",
    "jnlp",
    "inetloc",
    "webloc",
    "exe",
    "bat",
    "cmd",
    "msi",
    "ps1",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestResult {
    pub asset: Asset,
    pub duplicate: bool,
    pub source_site: String,
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let clean = input.split(',').next_back().unwrap_or(input).as_bytes();
    let estimated = clean.len() * 3 / 4;
    if estimated > MAX_CLIPBOARD_DECODED_BYTES {
        return Err("Clipboard payload exceeds 40 MB limit".into());
    }
    let mut out = Vec::with_capacity(estimated);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for &b in clean {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
            _ => return Err("Invalid base64 clipboard payload".into()),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            if out.len() >= MAX_CLIPBOARD_DECODED_BYTES {
                return Err("Clipboard payload exceeds 40 MB limit".into());
            }
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

pub struct AppState {
    pub db: Mutex<VaultDb>,
    pub recovery_notice: Mutex<Option<String>>,
}

impl AppState {
    // Validate after taking the same lock that protects the write. An import
    // can finish downloading after the user has switched vaults, even A → B → A.
    fn active_db(&self, session: &str) -> Result<std::sync::MutexGuard<'_, VaultDb>, String> {
        let db = self
            .db
            .lock()
            .map_err(|_| "Vault lock poisoned".to_string())?;
        if db.vault_session != session {
            return Err("The active vault changed. Please retry in the intended vault.".into());
        }
        Ok(db)
    }
}

// SQLite has committed when the export starts. A failed export must never
// cause the caller to roll back a successful mutation in the gallery.
#[derive(Serialize)]
pub struct Saved<T> {
    value: T,
    sync: Option<Result<SyncInfo, String>>,
}

fn saved<T>(db: &VaultDb, value: T) -> Saved<T> {
    Saved {
        value,
        sync: Some(db.write_sync_manifest()),
    }
}

// A duplicate or failed import leaves the previous export status intact.
fn import_result<T>(db: &VaultDb, value: T, changed: bool) -> Saved<T> {
    if changed {
        saved(db, value)
    } else {
        Saved { value, sync: None }
    }
}

#[derive(Serialize, Default)]
pub struct FileImports {
    results: Vec<IngestResult>,
    errors: Vec<String>,
}

#[tauri::command]
pub fn get_vault_state(state: State<'_, AppState>) -> Result<VaultState, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Vault lock poisoned".to_string())?;
    let mut vault_state = db.load_state().map_err(|e| e.to_string())?;
    if let Ok(notice) = state.recovery_notice.lock() {
        vault_state.recovery_notice = notice.clone();
    }
    Ok(vault_state)
}

#[tauri::command]
pub fn import_files(
    paths: Vec<String>,
    folder: Option<String>,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<FileImports>, String> {
    let mut db = state.active_db(&vault_session)?;
    let target = folder.unwrap_or_default();
    let mut batch = FileImports::default();
    for raw in paths {
        let path = Path::new(&raw);
        match db.import_file(path, &target) {
            Ok((asset, duplicate)) => batch.results.push(IngestResult {
                asset,
                duplicate,
                source_site: "File".into(),
            }),
            Err(err) => batch.errors.push(format!("{}: {err}", path.display())),
        }
    }
    let changed = batch.results.iter().any(|result| !result.duplicate);
    Ok(import_result(&db, batch, changed))
}

#[tauri::command]
pub async fn import_from_url(
    url: String,
    folder: Option<String>,
    tags: Option<Vec<String>>,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<IngestResult>, String> {
    // Perform blocking network resolution & download off the Tokio worker and DB lock
    let url_for_task = url.clone();
    let (resolved, bytes, poster_bytes) = tauri::async_runtime::spawn_blocking(move || {
        let resolved = resolve_media_url(&url_for_task)?;
        let max_bytes = if resolved.kind == "video" {
            80 * 1024 * 1024
        } else {
            30 * 1024 * 1024
        };
        let bytes =
            curl_download_bytes(&resolved.media_url, Some(&resolved.source_url), max_bytes)?;
        let poster_bytes = match &resolved.poster_url {
            Some(p_url) if is_safe_public_http_url(p_url) => {
                curl_download_bytes(p_url, Some(&resolved.source_url), 8 * 1024 * 1024).ok()
            }
            _ => None,
        };
        Ok::<_, String>((resolved, bytes, poster_bytes))
    })
    .await
    .map_err(|e| format!("Import task failed: {e}"))??;

    let slug: String = resolved
        .title
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .chars()
        .take(48)
        .collect();
    let filename = format!(
        "{}.{}",
        if slug.is_empty() { "capture" } else { &slug },
        resolved.ext.to_lowercase()
    );

    let all_tags = tags.unwrap_or_default();

    let target_folder = folder.unwrap_or_default();
    let mut db = state.active_db(&vault_session)?;
    let (asset, duplicate) = db.import_bytes(ImportBytesRequest {
        bytes: &bytes,
        orig_name: &filename,
        ext_upper: &resolved.ext,
        custom_title: Some(&resolved.title),
        custom_notes: Some(&resolved.notes),
        source_url: Some(&resolved.source_url),
        poster_bytes: poster_bytes.as_deref(),
        folder: &target_folder,
        extra_tags: &all_tags,
        width_hint: resolved.width,
        height_hint: resolved.height,
        duration_hint: resolved.duration.as_deref(),
    })?;
    Ok(import_result(
        &db,
        IngestResult {
            asset,
            duplicate,
            source_site: resolved.source_site,
        },
        !duplicate,
    ))
}

fn title_from_clipboard_filename(filename: &str) -> String {
    let trimmed = filename.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("image.png")
        || trimmed.eq_ignore_ascii_case("clipboard-capture.png")
        || trimmed
            .to_ascii_lowercase()
            .starts_with("clipboard-capture.")
    {
        return "Clipboard capture".into();
    }
    let stem = Path::new(trimmed)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .replace(['-', '_'], " ");
    let normalized = stem.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        "Clipboard capture".into()
    } else {
        normalized
    }
}

#[tauri::command]
pub fn import_clipboard_image(
    base64_data: String,
    filename: Option<String>,
    folder: Option<String>,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<IngestResult>, String> {
    let bytes = decode_base64(&base64_data)?;
    if bytes.is_empty() {
        return Err("Clipboard image is empty".into());
    }
    let provided_name = filename.unwrap_or_default();
    let title = title_from_clipboard_filename(&provided_name);
    let name = if provided_name.trim().is_empty() {
        "clipboard-capture.png".into()
    } else {
        provided_name
    };
    let ext = PathBuf::from(&name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("PNG")
        .to_uppercase();
    let target_folder = folder.unwrap_or_default();
    let mut db = state.active_db(&vault_session)?;
    let (asset, duplicate) = db.import_bytes(ImportBytesRequest {
        bytes: &bytes,
        orig_name: &name,
        ext_upper: &ext,
        custom_title: Some(&title),
        custom_notes: None,
        source_url: None,
        poster_bytes: None,
        folder: &target_folder,
        extra_tags: &[],
        width_hint: None,
        height_hint: None,
        duration_hint: None,
    })?;
    Ok(import_result(
        &db,
        IngestResult {
            asset,
            duplicate,
            source_site: "Clipboard".into(),
        },
        !duplicate,
    ))
}

#[tauri::command]
pub fn update_assets(
    payloads: Vec<AssetUpdatePayload>,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<()>, String> {
    let mut db = state.active_db(&vault_session)?;
    db.update_assets(&payloads).map_err(|e| e.to_string())?;
    Ok(saved(&db, ()))
}

#[tauri::command]
pub fn add_tag(
    asset_id: String,
    tag: String,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<Vec<String>>, String> {
    let mut db = state.active_db(&vault_session)?;
    let value = db.add_tag(&asset_id, &tag).map_err(|e| e.to_string())?;
    Ok(saved(&db, value))
}

#[tauri::command]
pub fn remove_tag(
    asset_id: String,
    tag: String,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<Vec<String>>, String> {
    let mut db = state.active_db(&vault_session)?;
    let value = db.remove_tag(&asset_id, &tag).map_err(|e| e.to_string())?;
    Ok(saved(&db, value))
}

#[tauri::command]
pub fn create_collection(
    name: String,
    parent: Option<String>,
    icon: Option<String>,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<Collection>, String> {
    let mut db = state.active_db(&vault_session)?;
    let value = db
        .create_collection(&name, parent, icon)
        .map_err(|e| e.to_string())?;
    Ok(saved(&db, value))
}

#[tauri::command]
pub fn rename_collection(
    id: String,
    new_name: String,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<Collection>, String> {
    let mut db = state.active_db(&vault_session)?;
    let value = db
        .rename_collection(&id, &new_name)
        .map_err(|e| e.to_string())?;
    Ok(saved(&db, value))
}

#[tauri::command]
pub fn update_collection_icon(
    id: String,
    icon: String,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<Collection>, String> {
    let mut db = state.active_db(&vault_session)?;
    let value = db
        .update_collection_icon(&id, &icon)
        .map_err(|e| e.to_string())?;
    Ok(saved(&db, value))
}

#[tauri::command]
pub fn delete_collection(
    id: String,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<()>, String> {
    let mut db = state.active_db(&vault_session)?;
    db.delete_collection(&id).map_err(|e| e.to_string())?;
    Ok(saved(&db, ()))
}

#[tauri::command]
pub fn reorder_collections(
    ordered_ids: Vec<String>,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<()>, String> {
    let mut db = state.active_db(&vault_session)?;
    db.reorder_collections(&ordered_ids)
        .map_err(|e| e.to_string())?;
    Ok(saved(&db, ()))
}

#[tauri::command]
pub fn delete_assets_permanently(
    asset_ids: Vec<String>,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<DeleteResult>, String> {
    let mut db = state.active_db(&vault_session)?;
    let value = db
        .delete_assets_permanently(&asset_ids)
        .map_err(|e| e.to_string())?;
    Ok(saved(&db, value))
}

#[tauri::command]
pub fn empty_trash(
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<Saved<DeleteResult>, String> {
    let mut db = state.active_db(&vault_session)?;
    let value = db.empty_trash().map_err(|e| e.to_string())?;
    Ok(saved(&db, value))
}

#[tauri::command]
pub fn set_theme(
    theme: String,
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .active_db(&vault_session)?
        .set_theme(&theme)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn sync_vault_now(
    vault_session: String,
    state: State<'_, AppState>,
) -> Result<SyncInfo, String> {
    state.active_db(&vault_session)?.write_sync_manifest()
}

#[tauri::command]
pub fn switch_vault_folder(
    path: String,
    vault_session: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<VaultState, String> {
    let mut guard = state.active_db(&vault_session)?;
    let new_dir = PathBuf::from(path);
    let new_db =
        VaultDb::open(new_dir.clone(), guard.seed_dir.clone()).map_err(|e| e.to_string())?;
    let next = new_db.load_state().map_err(|e| e.to_string())?;
    app.asset_protocol_scope()
        .allow_directory(new_dir.join("assets"), true)
        .map_err(|e| e.to_string())?;
    save_active_vault_dir(&new_dir)?;
    *guard = new_db;
    if let Ok(mut notice) = state.recovery_notice.lock() {
        *notice = None;
    }
    Ok(next)
}

#[tauri::command]
pub fn copy_file_to_clipboard(asset_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let path = {
        let db = state
            .db
            .lock()
            .map_err(|_| "Vault lock poisoned".to_string())?;
        db.get_asset_path(&asset_id)
            .ok_or_else(|| "Asset not found in vault".to_string())?
    };

    if !path.exists() {
        return Err(format!("Asset file not found: {}", path.display()));
    }

    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/osascript")
            .args([
                "-e",
                "on run argv",
                "-e",
                "set the clipboard to (POSIX file (item 1 of argv))",
                "-e",
                "end run",
                "--",
            ])
            .arg(&path)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Failed to copy file to clipboard".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn open_asset_in_app(asset_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let path = {
        let db = state
            .db
            .lock()
            .map_err(|_| "Vault lock poisoned".to_string())?;
        db.get_asset_path(&asset_id)
            .ok_or_else(|| "Asset not found in vault".to_string())?
    };
    if !path.exists() {
        return Err(format!("Asset file not found: {}", path.display()));
    }
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        let lower = ext.to_ascii_lowercase();
        if BLOCKED_OPEN_EXTENSIONS.contains(&lower.as_str()) {
            return Err(format!(
                "Opening executable or script files (.{lower}) directly from Linen is blocked for security"
            ));
        }
    }
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg("--")
            .arg(&path)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Failed to open asset in default application".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err("Only http(s) URLs can be opened externally".to_string());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Invalid external URL".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg("--")
            .arg(trimmed)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Failed to open URL in browser".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn reveal_assets_in_finder(
    asset_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let existing: Vec<PathBuf> = {
        let db = state
            .db
            .lock()
            .map_err(|_| "Vault lock poisoned".to_string())?;
        asset_ids
            .iter()
            .filter_map(|id| db.get_asset_path(id))
            .filter(|p| p.exists())
            .collect()
    };
    if existing.is_empty() {
        return Err("No asset files found to reveal".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let status = Command::new("/usr/bin/open")
            .arg("-R")
            .arg("--")
            .args(&existing)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Failed to reveal files in Finder".to_string());
        }
    }
    Ok(())
}

#[tauri::command]
pub fn reveal_asset_in_finder(asset_id: String, state: State<'_, AppState>) -> Result<(), String> {
    reveal_assets_in_finder(vec![asset_id], state)
}

fn is_mcp_executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    true
}

#[tauri::command]
pub fn get_mcp_config(state: State<'_, AppState>) -> Result<McpConfigInfo, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "Vault lock poisoned".to_string())?;
    let vault_path = db.vault_dir.to_string_lossy().to_string();

    let mut candidates: Vec<PathBuf> = Vec::new();
    let mut warning: Option<String> = None;

    if let Ok(exe) = std::env::current_exe() {
        let exe_str = exe.to_string_lossy();
        if exe_str.contains("/AppTranslocation/") || exe_str.starts_with("/Volumes/") {
            warning = Some(
                "Move Linen.app into /Applications and relaunch before copying your MCP config so the path stays stable."
                    .to_string(),
            );
        }
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("linen-mcp"));
        }
    }

    #[cfg(debug_assertions)]
    {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        candidates.push(
            manifest_dir
                .join("target")
                .join("release")
                .join("linen-mcp"),
        );
        candidates.push(manifest_dir.join("target").join("debug").join("linen-mcp"));
    }

    candidates.push(PathBuf::from(
        "/Applications/Linen.app/Contents/MacOS/linen-mcp",
    ));

    let chosen = candidates.iter().find(|p| is_mcp_executable(p));
    let binary_built = chosen.is_some();
    let chosen = chosen.unwrap_or(&candidates[0]);
    let binary_path = chosen.to_string_lossy().to_string();

    let config_val = serde_json::json!({
        "mcpServers": {
            "linen": {
                "command": binary_path,
                "args": ["--vault", vault_path]
            }
        }
    });
    let config_json =
        serde_json::to_string_pretty(&config_val).unwrap_or_else(|_| "{}".to_string());

    Ok(McpConfigInfo {
        binary_path,
        vault_path,
        config_json,
        binary_built,
        warning,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn mcp_requires_an_executable_file() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("linen_mcp_{}", uuid::Uuid::new_v4()));
        let path = root.join("linen-mcp");
        std::fs::create_dir(&root).unwrap();
        assert!(!is_mcp_executable(&root));
        assert!(!is_mcp_executable(&path));
        std::fs::write(&path, b"fixture").unwrap();
        assert!(!is_mcp_executable(&path));
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(is_mcp_executable(&path));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn export_status_preserves_committed_results_and_tracks_empty_trash() {
        let root = std::env::temp_dir().join(format!("linen_export_{}", uuid::Uuid::new_v4()));
        let mut db = VaultDb::open(root.clone(), None).unwrap();
        let input = root.join("sample.svg");
        let manifest = root.join("linen-vault.json");
        std::fs::write(&input, b"<svg/>").unwrap();
        let (asset, _) = db.import_file(&input, "").unwrap();
        std::fs::create_dir(&manifest).unwrap();
        let response = serde_json::to_value(saved(&db, &asset)).unwrap();
        assert_eq!(response["value"]["id"], asset.id);
        assert!(response["sync"]["Err"].is_string());
        assert_eq!(db.load_state().unwrap().sync.last_synced_label, "Pending");
        std::fs::remove_dir(&manifest).unwrap();
        let (_, duplicate) = db.import_file(&input, "").unwrap();
        assert!(import_result(&db, (), !duplicate).sync.is_none());
        assert!(!manifest.exists());
        assert_eq!(db.write_sync_manifest().unwrap().total_assets, 1);

        let change = serde_json::from_value(serde_json::json!({
            "id": asset.id, "trashed": true
        }))
        .unwrap();
        db.update_assets(&[change]).unwrap();
        assert_eq!(saved(&db, ()).sync.unwrap().unwrap().total_assets, 0);
        let deleted = db.empty_trash().unwrap();
        let response = serde_json::to_value(saved(&db, deleted)).unwrap();
        assert_eq!(response["value"]["deleted"], 1);
        assert_eq!(response["sync"]["Ok"]["totalAssets"], 0);
        let export: serde_json::Value =
            serde_json::from_slice(&std::fs::read(manifest).unwrap()).unwrap();
        assert_eq!(export["assets"], serde_json::json!([]));
        drop(db);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn stale_session_cannot_delete_after_switch_or_reopen() {
        let root = std::env::temp_dir().join(format!("linen_switch_{}", uuid::Uuid::new_v4()));
        let a = root.join("A");
        let b = root.join("B");
        let mut original = VaultDb::open(a.clone(), None).unwrap();
        let input = root.join("sample.svg");
        std::fs::write(&input, b"<svg/>").unwrap();
        let (asset, _) = original.import_file(&input, "").unwrap();
        let session = original.vault_session.clone();
        let state = AppState {
            db: Mutex::new(original),
            recovery_notice: Mutex::new(None),
        };
        assert!(state.active_db(&session).is_ok());
        *state.db.lock().unwrap() = VaultDb::open(b, None).unwrap();
        assert!(state.active_db(&session).is_err());
        *state.db.lock().unwrap() = VaultDb::open(a, None).unwrap();
        let stale_delete = state.active_db(&session).and_then(|mut db| {
            db.delete_asset_permanently(&asset.id)
                .map_err(|e| e.to_string())
        });
        assert!(stale_delete.is_err());
        assert!(state.db.lock().unwrap().get_asset_path(&asset.id).is_some());
        drop(state);
        std::fs::remove_dir_all(root).unwrap();
    }
}
