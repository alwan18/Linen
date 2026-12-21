pub mod color;
mod commands;
pub mod db;
mod ingest;
pub mod mcp;
pub mod models;

use commands::AppState;
use db::{default_vault_dir, VaultDb};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

fn resolve_seed_dir(app: &tauri::App) -> Option<PathBuf> {
    if let Ok(res_dir) = app.path().resource_dir() {
        let candidate = res_dir.join("resources").join("seed-assets");
        if candidate.exists() {
            return Some(candidate);
        }
        let flat = res_dir.join("seed-assets");
        if flat.exists() {
            return Some(flat);
        }
    }
    let dev_candidate = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("seed-assets");
    if dev_candidate.exists() {
        return Some(dev_candidate);
    }
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let vault_dir = default_vault_dir();
            let seed_dir = resolve_seed_dir(app);
            let vault_db = VaultDb::open(vault_dir, seed_dir)?;
            app.manage(AppState {
                db: Mutex::new(vault_db),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_vault_state,
            commands::import_files,
            commands::import_from_url,
            commands::import_clipboard_image,
            commands::update_asset,
            commands::add_tag,
            commands::remove_tag,
            commands::create_collection,
            commands::rename_collection,
            commands::update_collection_icon,
            commands::delete_collection,
            commands::reorder_collections,
            commands::delete_asset_permanently,
            commands::empty_trash,
            commands::set_theme,
            commands::sync_vault_now,
            commands::switch_vault_folder,
            commands::copy_file_to_clipboard,
            commands::open_asset_in_app,
            commands::reveal_asset_in_finder,
            commands::reveal_assets_in_finder,
            commands::get_mcp_config,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Linen");
}
