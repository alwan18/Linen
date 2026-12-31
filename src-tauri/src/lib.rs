pub mod color;
mod commands;
pub mod db;
mod ingest;
pub mod mcp;
pub mod models;

use commands::AppState;
use db::{default_fallback_vault_dir, default_vault_dir, VaultDb};
use std::sync::Mutex;
use tauri::Manager;

fn open_vault_with_recovery(app: &tauri::App) -> Result<(VaultDb, Option<String>), Box<dyn std::error::Error>> {
    let preferred = default_vault_dir();
    match VaultDb::open(preferred.clone(), None) {
        Ok(db) => Ok((db, None)),
        Err(primary_err) => {
            let notice = format!(
                "Could not open saved vault at '{}' ({}). Loaded fallback vault instead. Use Choose Folder to reconnect.",
                preferred.display(),
                primary_err
            );
            let fallback = default_fallback_vault_dir();
            if fallback != preferred {
                if let Ok(db) = VaultDb::open(fallback, None) {
                    return Ok((db, Some(notice)));
                }
            }
            if let Ok(local_data) = app.path().app_local_data_dir() {
                let app_vault = local_data.join("Linen Vault");
                if let Ok(db) = VaultDb::open(app_vault, None) {
                    return Ok((db, Some(notice)));
                }
            }
            let temp_vault = std::env::temp_dir().join("Linen Vault Recovery");
            let db = VaultDb::open(temp_vault, None)?;
            Ok((db, Some(notice)))
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let (vault_db, recovery_notice) = open_vault_with_recovery(app)?;
            let assets_dir = vault_db.vault_dir.join("assets");
            let _ = app.asset_protocol_scope().allow_directory(&assets_dir, true);
            app.manage(AppState {
                db: Mutex::new(vault_db),
                recovery_notice: Mutex::new(recovery_notice),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_vault_state,
            commands::import_files,
            commands::import_from_url,
            commands::import_clipboard_image,
            commands::update_assets,
            commands::add_tag,
            commands::remove_tag,
            commands::create_collection,
            commands::rename_collection,
            commands::update_collection_icon,
            commands::delete_collection,
            commands::reorder_collections,
            commands::delete_assets_permanently,
            commands::empty_trash,
            commands::set_theme,
            commands::sync_vault_now,
            commands::switch_vault_folder,
            commands::copy_file_to_clipboard,
            commands::open_asset_in_app,
            commands::open_external_url,
            commands::reveal_asset_in_finder,
            commands::reveal_assets_in_finder,
            commands::get_mcp_config,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Linen");
}
