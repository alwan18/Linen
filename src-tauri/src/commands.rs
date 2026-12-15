use crate::db::{save_active_vault_dir, VaultDb};
use crate::ingest::{curl_download_bytes, resolve_media_url};
use crate::models::{Asset, AssetUpdatePayload, Collection, SyncInfo, VaultState};
use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;
use std::sync::Mutex;
use tauri::State;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestResult {
    pub asset: Asset,
    pub duplicate: bool,
    pub source_site: String,
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let clean = input
        .split(',')
        .next_back()
        .unwrap_or(input)
        .as_bytes();
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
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
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

pub struct AppState {
    pub db: Mutex<VaultDb>,
}

#[tauri::command]
pub fn get_vault_state(state: State<'_, AppState>) -> Result<VaultState, String> {
    let db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.load_state().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_files(
    paths: Vec<String>,
    folder: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<Asset>, String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    let target_folder = folder.unwrap_or_default();
    let mut imported = Vec::new();
    for raw in paths {
        let p = PathBuf::from(raw);
        if p.is_file() {
            imported.push(db.import_file(&p, &target_folder)?);
        }
    }
    db.write_sync_manifest().ok();
    Ok(imported)
}

#[tauri::command]
pub async fn import_from_url(
    url: String,
    folder: Option<String>,
    tags: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> Result<IngestResult, String> {
    // Perform network resolution & download off the DB lock
    let resolved = resolve_media_url(&url)?;
    let max_bytes = if resolved.kind == "video" {
        80 * 1024 * 1024
    } else {
        30 * 1024 * 1024
    };
    let bytes = curl_download_bytes(&resolved.media_url, Some(&resolved.source_url), max_bytes)?;
    let poster_bytes = match &resolved.poster_url {
        Some(p_url) => curl_download_bytes(p_url, Some(&resolved.source_url), 8 * 1024 * 1024).ok(),
        None => None,
    };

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
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    let (asset, duplicate) = db.import_bytes(
        &bytes,
        &filename,
        &resolved.ext,
        Some(&resolved.title),
        Some(&resolved.notes),
        Some(&resolved.source_url),
        poster_bytes.as_deref(),
        &target_folder,
        &all_tags,
    )?;
    if !duplicate {
        db.write_sync_manifest().ok();
    }
    Ok(IngestResult {
        asset,
        duplicate,
        source_site: resolved.source_site,
    })
}

#[tauri::command]
pub fn import_clipboard_image(
    base64_data: String,
    filename: Option<String>,
    folder: Option<String>,
    state: State<'_, AppState>,
) -> Result<IngestResult, String> {
    let bytes = decode_base64(&base64_data)?;
    if bytes.is_empty() {
        return Err("Clipboard image is empty".into());
    }
    let name = filename.unwrap_or_else(|| "clipboard-capture.png".into());
    let ext = PathBuf::from(&name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("PNG")
        .to_uppercase();
    let target_folder = folder.unwrap_or_default();
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    let (asset, duplicate) = db.import_bytes(
        &bytes,
        &name,
        &ext,
        Some("Clipboard capture"),
        None,
        None,
        None,
        &target_folder,
        &[],
    )?;
    if !duplicate {
        db.write_sync_manifest().ok();
    }
    Ok(IngestResult {
        asset,
        duplicate,
        source_site: "Clipboard".into(),
    })
}

#[tauri::command]
pub fn update_asset(
    payload: AssetUpdatePayload,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.update_asset(&payload).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_tag(
    asset_id: String,
    tag: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.add_tag(&asset_id, &tag).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remove_tag(
    asset_id: String,
    tag: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.remove_tag(&asset_id, &tag).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_collection(
    name: String,
    parent: Option<String>,
    icon: Option<String>,
    state: State<'_, AppState>,
) -> Result<Collection, String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.create_collection(&name, parent, icon)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_collection(
    id: String,
    new_name: String,
    state: State<'_, AppState>,
) -> Result<Collection, String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.rename_collection(&id, &new_name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_collection_icon(
    id: String,
    icon: String,
    state: State<'_, AppState>,
) -> Result<Collection, String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.update_collection_icon(&id, &icon)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_collection(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.delete_collection(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reorder_collections(
    ordered_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.reorder_collections(&ordered_ids)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_asset_permanently(
    asset_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.delete_asset_permanently(&asset_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn empty_trash(state: State<'_, AppState>) -> Result<usize, String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.empty_trash().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_theme(theme: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.set_theme(&theme).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn sync_vault_now(state: State<'_, AppState>) -> Result<SyncInfo, String> {
    let db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    db.write_sync_manifest()?;
    let full = db.load_state().map_err(|e| e.to_string())?;
    Ok(full.sync)
}

#[tauri::command]
pub fn switch_vault_folder(
    path: String,
    state: State<'_, AppState>,
) -> Result<VaultState, String> {
    let new_dir = PathBuf::from(path);
    let mut guard = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    let seed_dir = guard.seed_dir.clone();
    let new_db = VaultDb::open(new_dir.clone(), seed_dir).map_err(|e| e.to_string())?;
    save_active_vault_dir(&new_dir);
    *guard = new_db;
    guard.write_sync_manifest().ok();
    guard.load_state().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn copy_file_to_clipboard(asset_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    let path = db
        .get_asset_path(&asset_id)
        .ok_or_else(|| "Asset not found".to_string())?;

    #[cfg(target_os = "macos")]
    {
        if path.exists() {
            let escaped = path.to_string_lossy().replace('"', "\\\"");
            let script = format!("set the clipboard to (POSIX file \"{escaped}\")");
            let status = Command::new("osascript")
                .args(["-e", &script])
                .status()
                .map_err(|e| e.to_string())?;
            if status.success() {
                return Ok(());
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn open_asset_in_app(asset_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    let path = db
        .get_asset_path(&asset_id)
        .ok_or_else(|| "Asset not found".to_string())?;
    if path.exists() {
        #[cfg(target_os = "macos")]
        {
            Command::new("open")
                .arg(&path)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn reveal_asset_in_finder(asset_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.lock().map_err(|_| "Vault lock poisoned".to_string())?;
    let path = db
        .get_asset_path(&asset_id)
        .ok_or_else(|| "Asset not found".to_string())?;
    if path.exists() {
        #[cfg(target_os = "macos")]
        {
            Command::new("open")
                .args(["-R", &path.to_string_lossy()])
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
