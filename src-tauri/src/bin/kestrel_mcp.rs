use kestrel_app_lib::db::default_vault_dir;
use kestrel_app_lib::mcp::run_stdio_server;
use std::path::PathBuf;

fn resolve_vault_dir_from_args() -> PathBuf {
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--vault" {
            if let Some(val) = args.next() {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    return PathBuf::from(trimmed);
                }
            }
        } else if let Some(val) = arg.strip_prefix("--vault=") {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
    }
    if let Ok(env_dir) = std::env::var("KESTREL_VAULT_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    default_vault_dir()
}

fn main() {
    let vault_dir = resolve_vault_dir_from_args();
    if let Err(err) = run_stdio_server(vault_dir) {
        eprintln!("kestrel-mcp error: {err}");
        std::process::exit(1);
    }
}
