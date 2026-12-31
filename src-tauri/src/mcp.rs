use crate::db::VaultDb;
use crate::models::{Asset, Collection, SyncInfo, VaultState};
use image::imageops::FilterType;
use rusqlite::OptionalExtension;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};

const SERVER_NAME: &str = "linen";
const SERVER_VERSION: &str = env!("CARGO_PKG_VERSION");
const DEFAULT_PROTOCOL_VERSION: &str = "2024-11-05";
const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &["2025-03-26", "2024-11-05"];
const MAX_INLINE_IMAGE_BYTES: usize = 4 * 1024 * 1024;
const MAX_RESOURCE_BLOB_BYTES: usize = 8 * 1024 * 1024;
const MAX_INLINE_TEXT_BYTES: usize = 512 * 1024;

pub struct McpServer {
    vault_dir: PathBuf,
}

impl McpServer {
    pub fn new(vault_dir: PathBuf) -> Self {
        Self { vault_dir }
    }

    fn load_vault_state(&self) -> Result<VaultState, String> {
        let db_path = self.vault_dir.join("vault.db");
        if db_path.exists() {
            let db = VaultDb::open_read_only(self.vault_dir.clone())
                .map_err(|e| format!("Failed to open Linen vault database: {e}"))?;
            return db
                .load_state()
                .map_err(|e| format!("Failed to read Linen vault state: {e}"));
        }

        let manifest_path = self.vault_dir.join("linen-vault.json");
        if manifest_path.exists() {
            let raw = fs::read_to_string(&manifest_path)
                .map_err(|e| format!("Failed to read linen-vault.json: {e}"))?;
            let parsed: Value = serde_json::from_str(&raw)
                .map_err(|e| format!("Failed to parse linen-vault.json: {e}"))?;
            let assets: Vec<Asset> = serde_json::from_value(
                parsed.get("assets").cloned().unwrap_or_else(|| json!([])),
            )
            .map_err(|e| format!("Invalid assets in linen-vault.json: {e}"))?;
            let collections: Vec<Collection> = serde_json::from_value(
                parsed
                    .get("collections")
                    .cloned()
                    .unwrap_or_else(|| json!([])),
            )
            .map_err(|e| format!("Invalid collections in linen-vault.json: {e}"))?;
            let total_assets = assets.iter().filter(|a| !a.trashed).count();
            return Ok(VaultState {
                assets,
                collections,
                sync: SyncInfo {
                    vault_path: self.vault_dir.to_string_lossy().to_string(),
                    vault_session: String::new(),
                    last_synced_label: parsed
                        .get("exportedAt")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Snapshot")
                        .to_string(),
                    total_assets,
                },
                theme: "dark".to_string(),
                recovery_notice: None,
            });
        }

        Err(format!(
            "No Linen vault found at {}. Launch the Linen desktop app first or pass --vault <path>.",
            self.vault_dir.display()
        ))
    }

    fn load_asset(&self, id_or_filename: &str) -> Result<Asset, String> {
        let needle = id_or_filename.trim();
        let asset = if self.vault_dir.join("vault.db").exists() {
            let db = VaultDb::open_read_only(self.vault_dir.clone())
                .map_err(|e| format!("Failed to open Linen vault database: {e}"))?;
            lookup_asset(&db, needle).map_err(|e| format!("Failed to read Linen asset: {e}"))?
        } else {
            let state = self.load_vault_state()?;
            find_asset(&state.assets, needle).cloned()
        };
        asset.ok_or_else(|| format!("Asset not found: {id_or_filename}"))
    }

    pub fn handle_message(&self, msg: &Value) -> Option<Value> {
        let id = msg.get("id").cloned();
        let method = msg.get("method").and_then(|v| v.as_str());
        let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));

        let Some(method) = method else {
            return id.map(|req_id| jsonrpc_error(req_id, -32600, "Invalid Request: missing method"));
        };

        // Notifications have no id and expect no response.
        let req_id = id?;

        match method {
            "initialize" => {
                let requested = params
                    .get("protocolVersion")
                    .and_then(|v| v.as_str())
                    .unwrap_or(DEFAULT_PROTOCOL_VERSION);
                let negotiated = if SUPPORTED_PROTOCOL_VERSIONS.contains(&requested) {
                    requested
                } else {
                    DEFAULT_PROTOCOL_VERSION
                };
                Some(jsonrpc_ok(
                    req_id,
                    json!({
                        "protocolVersion": negotiated,
                        "capabilities": {
                            "tools": {},
                            "resources": {}
                        },
                        "serverInfo": {
                            "name": SERVER_NAME,
                            "version": SERVER_VERSION
                        },
                        "instructions": "Read-only MCP server for Linen visual asset vaults. Use get_vault_summary, list_collections, list_assets, search_by_color, get_asset, and read_asset_file (or linen:// resources) to inspect collections, metadata, source URLs, colors, and actual image or video files."
                    }),
                ))
            }
            "ping" => Some(jsonrpc_ok(req_id, json!({}))),
            "tools/list" => Some(jsonrpc_ok(req_id, json!({ "tools": tool_definitions() }))),
            "tools/call" => {
                let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let args = params
                    .get("arguments")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                match self.call_tool(name, &args) {
                    Ok(result) => Some(jsonrpc_ok(req_id, result)),
                    Err(err) => Some(jsonrpc_ok(
                        req_id,
                        json!({
                            "content": [{ "type": "text", "text": err }],
                            "isError": true
                        }),
                    )),
                }
            }
            "resources/list" => match self.list_resources() {
                Ok(resources) => Some(jsonrpc_ok(req_id, json!({ "resources": resources }))),
                Err(err) => Some(jsonrpc_error(req_id, -32000, &err)),
            },
            "resources/templates/list" => Some(jsonrpc_ok(
                req_id,
                json!({
                    "resourceTemplates": [
                        {
                            "uriTemplate": "linen://asset/{id}",
                            "name": "Linen asset file",
                            "description": "Reads an asset file (image blob, SVG text, or video metadata) from the Linen vault by asset ID."
                        },
                        {
                            "uriTemplate": "linen://asset/{id}/metadata",
                            "name": "Linen asset metadata",
                            "description": "Reads structured JSON metadata (title, colors, collection, source URL, dimensions, file path) for an asset ID.",
                            "mimeType": "application/json"
                        }
                    ]
                }),
            )),
            "resources/read" => {
                let uri = params.get("uri").and_then(|v| v.as_str()).unwrap_or("");
                match self.read_resource(uri) {
                    Ok(contents) => Some(jsonrpc_ok(req_id, json!({ "contents": contents }))),
                    Err(err) => Some(jsonrpc_error(req_id, -32002, &err)),
                }
            }
            _ => Some(jsonrpc_error(
                req_id,
                -32601,
                &format!("Method not found: {method}"),
            )),
        }
    }

    fn call_tool(&self, name: &str, args: &Value) -> Result<Value, String> {
        match name {
            "get_vault_summary" => Ok(tool_json_result(&build_vault_summary(&self.load_vault_state()?))),
            "list_collections" => Ok(tool_json_result(&build_collections_list(&self.load_vault_state()?))),
            "list_assets" => Ok(tool_json_result(&filter_assets(&self.load_vault_state()?, args))),
            "search_by_color" => {
                let hex = args.get("hex").and_then(|v| v.as_str()).ok_or_else(|| {
                    "Missing required argument: hex (example: \"#6DB8DF\")".to_string()
                })?;
                let threshold = args
                    .get("threshold")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(85.0)
                    .clamp(1.0, 442.0);
                let limit = args
                    .get("limit")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(25)
                    .clamp(1, 200) as usize;
                let res = search_assets_by_color(&self.load_vault_state()?, hex, threshold, limit)?;
                Ok(tool_json_result(&res))
            }
            "get_asset" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "Missing required argument: id".to_string())?;
                let asset = self.load_asset(id)?;
                let detail = self.build_asset_detail(&asset);
                Ok(tool_json_result(&detail))
            }
            "read_asset_file" => {
                let id = args
                    .get("id")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| "Missing required argument: id".to_string())?;
                let include_image = args
                    .get("includeImage")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                let max_dim = args
                    .get("maxDimension")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(1600)
                    .clamp(128, 4096) as u32;
                let asset = self.load_asset(id)?;
                self.read_asset_tool_result(&asset, include_image, max_dim)
            }
            _ => Err(format!("Unknown tool: {name}")),
        }
    }

    fn list_resources(&self) -> Result<Vec<Value>, String> {
        let state = self.load_vault_state()?;
        let mut resources = vec![
            json!({
                "uri": "linen://vault/summary",
                "name": "Linen Vault Summary",
                "description": "High-level summary of the Linen vault, counts, formats, and top colors.",
                "mimeType": "application/json"
            }),
            json!({
                "uri": "linen://vault/collections",
                "name": "Linen Collections",
                "description": "All collections and nested sub-collections with asset counts.",
                "mimeType": "application/json"
            }),
        ];

        for asset in state.assets.iter().filter(|a| !a.trashed).take(500) {
            resources.push(json!({
                "uri": format!("linen://asset/{}", asset.id),
                "name": asset.title,
                "description": format!(
                    "{} ({}, folder: {})",
                    asset.filename,
                    asset.asset_type,
                    if asset.folder.is_empty() { "Uncategorized" } else { &asset.folder }
                ),
                "mimeType": mime_for_asset_type(&asset.asset_type, &asset.filename)
            }));
        }

        Ok(resources)
    }

    fn read_resource(&self, uri: &str) -> Result<Vec<Value>, String> {
        if uri == "linen://vault/summary" {
            let state = self.load_vault_state()?;
            let text = serde_json::to_string_pretty(&build_vault_summary(&state))
                .map_err(|e| e.to_string())?;
            return Ok(vec![json!({
                "uri": uri,
                "mimeType": "application/json",
                "text": text
            })]);
        }
        if uri == "linen://vault/collections" {
            let state = self.load_vault_state()?;
            let text = serde_json::to_string_pretty(&build_collections_list(&state))
                .map_err(|e| e.to_string())?;
            return Ok(vec![json!({
                "uri": uri,
                "mimeType": "application/json",
                "text": text
            })]);
        }

        if let Some(rest) = uri.strip_prefix("linen://asset/") {
            if let Some(id) = rest.strip_suffix("/metadata") {
                let asset = self.load_asset(id)?;
                let text = serde_json::to_string_pretty(&self.build_asset_detail(&asset))
                    .map_err(|e| e.to_string())?;
                return Ok(vec![json!({
                    "uri": uri,
                    "mimeType": "application/json",
                    "text": text
                })]);
            }

            let asset = self.load_asset(rest)?;
            let path = self.resolve_safe_vault_path(&asset.file_path)?;
            let mime = mime_for_asset_type(&asset.asset_type, &asset.filename);
            let metadata = fs::metadata(&path)
                .map_err(|e| format!("Asset file unavailable on disk: {e}"))?;

            if is_text_like(&asset.asset_type, &asset.filename)
                && metadata.len() as usize <= MAX_INLINE_TEXT_BYTES
            {
                let text = fs::read_to_string(&path)
                    .map_err(|e| format!("Failed reading text asset: {e}"))?;
                return Ok(vec![json!({
                    "uri": uri,
                    "mimeType": mime,
                    "text": text
                })]);
            }

            if metadata.len() as usize <= MAX_RESOURCE_BLOB_BYTES {
                let bytes =
                    fs::read(&path).map_err(|e| format!("Failed reading asset bytes: {e}"))?;
                return Ok(vec![json!({
                    "uri": uri,
                    "mimeType": mime,
                    "blob": base64_encode(&bytes)
                })]);
            }

            let text = serde_json::to_string_pretty(&json!({
                "note": "File exceeds 8 MB inline resource limit; inspect via filePath on disk or call read_asset_file for poster preview.",
                "asset": self.build_asset_detail(&asset)
            }))
            .map_err(|e| e.to_string())?;
            return Ok(vec![json!({
                "uri": uri,
                "mimeType": "application/json",
                "text": text
            })]);
        }

        Err(format!("Unknown resource URI: {uri}"))
    }

    fn resolve_safe_vault_path(&self, raw: &str) -> Result<PathBuf, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("Asset has no local file path".to_string());
        }
        let assets_dir = self.vault_dir.join("assets");
        let assets_canon = fs::canonicalize(&assets_dir)
            .map_err(|e| format!("Cannot resolve vault assets directory: {e}"))?;
        let candidate = PathBuf::from(trimmed);
        let full = if !candidate.is_absolute() {
            self.vault_dir.join(&candidate)
        } else if candidate.exists() {
            candidate
        } else if let Some(fname) = candidate.file_name() {
            assets_dir.join(fname)
        } else {
            candidate
        };
        let file_canon = fs::canonicalize(&full)
            .map_err(|e| format!("Asset file not found on disk ({}): {e}", full.display()))?;
        if !file_canon.starts_with(&assets_canon) || !file_canon.is_file() {
            return Err(
                "Access denied: file path is outside the active Linen vault assets directory"
                    .to_string(),
            );
        }
        Ok(file_canon)
    }

    fn build_asset_detail(&self, asset: &Asset) -> Value {
        let file_check = self.resolve_safe_vault_path(&asset.file_path).ok();
        let disk_size_bytes = file_check
            .as_ref()
            .and_then(|p| fs::metadata(p).ok())
            .map(|m| m.len());
        let poster_exists = asset
            .poster_url
            .as_deref()
            .and_then(|p| self.resolve_safe_vault_path(p).ok())
            .is_some();

        json!({
            "id": asset.id,
            "title": asset.title,
            "filename": asset.filename,
            "filePath": file_check
                .as_ref()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|| asset.file_path.clone()),
            "fileExists": file_check.is_some(),
            "diskSizeBytes": disk_size_bytes,
            "posterUrl": asset.poster_url,
            "posterExists": poster_exists,
            "sourceUrl": asset.url,
            "dimensions": asset.dimensions,
            "size": asset.size,
            "sizeBytes": asset.size_bytes,
            "assetType": asset.asset_type,
            "mimeType": mime_for_asset_type(&asset.asset_type, &asset.filename),
            "duration": asset.duration,
            "imported": asset.imported,
            "folder": asset.folder,
            "collectionGroup": asset.collection_group,
            "colors": asset.colors,
            "tone": asset.tone,
            "bookmarked": asset.bookmarked,
            "trashed": asset.trashed,
            "tags": asset.tags,
            "notes": asset.notes,
            "sha256": asset.sha256,
            "resourceUri": format!("linen://asset/{}", asset.id)
        })
    }

    fn read_asset_tool_result(
        &self,
        asset: &Asset,
        include_image: bool,
        max_dim: u32,
    ) -> Result<Value, String> {
        let mut content: Vec<Value> = Vec::new();
        let mut detail = self.build_asset_detail(asset);

        match self.resolve_safe_vault_path(&asset.file_path) {
            Ok(path) => {
                if is_text_like(&asset.asset_type, &asset.filename) {
                    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
                    if meta.len() as usize <= MAX_INLINE_TEXT_BYTES {
                        if let Ok(text_body) = fs::read_to_string(&path) {
                            detail["textContentIncluded"] = json!(true);
                            content.push(json!({
                                "type": "text",
                                "text": serde_json::to_string_pretty(&detail).unwrap_or_default()
                            }));
                            content.push(json!({
                                "type": "text",
                                "text": text_body
                            }));
                            return Ok(json!({ "content": content }));
                        }
                    }
                }

                if include_image && is_raster_image(&asset.asset_type, &asset.filename) {
                    match encode_image_for_mcp(&path, &asset.asset_type, max_dim) {
                        Ok((b64, mime, resized)) => {
                            detail["imageIncluded"] = json!(true);
                            detail["imageResized"] = json!(resized);
                            content.push(json!({
                                "type": "text",
                                "text": serde_json::to_string_pretty(&detail).unwrap_or_default()
                            }));
                            content.push(json!({
                                "type": "image",
                                "data": b64,
                                "mimeType": mime
                            }));
                            return Ok(json!({ "content": content }));
                        }
                        Err(err) => {
                            detail["imageWarning"] = json!(err);
                        }
                    }
                } else if include_image && is_video(&asset.asset_type, &asset.filename) {
                    if let Some(poster_raw) = asset.poster_url.as_deref() {
                        if let Ok(poster_path) = self.resolve_safe_vault_path(poster_raw) {
                            let poster_ext = poster_path
                                .extension()
                                .and_then(|e| e.to_str())
                                .unwrap_or("webp")
                                .to_ascii_uppercase();
                            if let Ok((b64, mime, resized)) =
                                encode_image_for_mcp(&poster_path, &poster_ext, max_dim)
                            {
                                detail["posterImageIncluded"] = json!(true);
                                detail["imageResized"] = json!(resized);
                                content.push(json!({
                                    "type": "text",
                                    "text": serde_json::to_string_pretty(&detail).unwrap_or_default()
                                }));
                                content.push(json!({
                                    "type": "image",
                                    "data": b64,
                                    "mimeType": mime
                                }));
                                return Ok(json!({ "content": content }));
                            }
                        }
                    }
                }
            }
            Err(err) => {
                detail["fileError"] = json!(err);
            }
        }

        content.push(json!({
            "type": "text",
            "text": serde_json::to_string_pretty(&detail).unwrap_or_default()
        }));
        Ok(json!({ "content": content }))
    }
}

pub fn run_stdio_server(vault_dir: PathBuf) -> io::Result<()> {
    let server = McpServer::new(vault_dir);
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());

    for line in stdin.lock().lines() {
        let line = line?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(msg) => server.handle_message(&msg),
            Err(err) => Some(jsonrpc_error(
                Value::Null,
                -32700,
                &format!("Parse error: {err}"),
            )),
        };
        if let Some(resp) = response {
            serde_json::to_writer(&mut out, &resp)
                .map_err(|e| io::Error::other(e.to_string()))?;
            out.write_all(b"\n")?;
            out.flush()?;
        }
    }
    Ok(())
}

fn jsonrpc_ok(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result
    })
}

fn jsonrpc_error(id: Value, code: i32, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message
        }
    })
}

fn tool_json_result(value: &Value) -> Value {
    json!({
        "content": [{
            "type": "text",
            "text": serde_json::to_string_pretty(value).unwrap_or_else(|_| "{}".to_string())
        }]
    })
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "get_vault_summary",
            "description": "Get an overview of the Linen vault: path, asset counts, collections hierarchy, file formats, and top palette colors.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "list_collections",
            "description": "List all collections and nested sub-collections in Linen along with their asset counts and icons.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "list_assets",
            "description": "List or search assets in the Linen vault by collection/folder, text query, bookmark state, or media type.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": {
                        "type": "string",
                        "description": "Optional collection name, parent group name, 'Bookmarks', 'Uncategorized', 'Trash', or 'All Assets'."
                    },
                    "query": {
                        "type": "string",
                        "description": "Optional case-insensitive substring search across title, filename, source URL, folder, asset type, tags, notes, and hex colors."
                    },
                    "bookmarked": {
                        "type": "boolean",
                        "description": "Filter by loved/bookmarked state."
                    },
                    "assetType": {
                        "type": "string",
                        "description": "Filter by exact format (JPG, PNG, WEBP, SVG, MP4, MOV, FIG) or category ('image', 'video')."
                    },
                    "includeTrashed": {
                        "type": "boolean",
                        "description": "Include trashed assets (default false)."
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 500,
                        "description": "Maximum number of assets to return (default 50)."
                    },
                    "offset": {
                        "type": "integer",
                        "minimum": 0,
                        "description": "Pagination offset (default 0)."
                    }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "search_by_color",
            "description": "Find Linen assets whose extracted color palette matches a hex color (e.g. '#6DB8DF'), sorted by closest perceptual RGB distance.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "hex": {
                        "type": "string",
                        "description": "Target hex color, such as '#6DB8DF'."
                    },
                    "threshold": {
                        "type": "number",
                        "description": "Maximum Euclidean RGB distance (default 85)."
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 200,
                        "description": "Maximum matches to return (default 25)."
                    }
                },
                "required": ["hex"],
                "additionalProperties": false
            }
        },
        {
            "name": "get_asset",
            "description": "Get full metadata, source URL, palette colors, and local file path for a single Linen asset by ID or filename.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": {
                        "type": "string",
                        "description": "Asset ID (or exact filename)."
                    }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        },
        {
            "name": "read_asset_file",
            "description": "Read an actual asset file from Linen. Returns structured metadata plus an inline visual image block for images (or poster frame for videos) and UTF-8 text for SVG/text files.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": {
                        "type": "string",
                        "description": "Asset ID (or exact filename)."
                    },
                    "includeImage": {
                        "type": "boolean",
                        "description": "Whether to attach the inline image/poster block (default true)."
                    },
                    "maxDimension": {
                        "type": "integer",
                        "minimum": 128,
                        "maximum": 4096,
                        "description": "Max width/height in pixels before downscaling large images for AI vision (default 1600)."
                    }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        }
    ])
}

fn build_vault_summary(state: &VaultState) -> Value {
    let live: Vec<&Asset> = state.assets.iter().filter(|a| !a.trashed).collect();
    let trashed_count = state.assets.len() - live.len();
    let bookmarked_count = live.iter().filter(|a| a.bookmarked).count();
    let uncategorized_count = live.iter().filter(|a| a.folder.is_empty()).count();

    let mut formats: BTreeMap<String, usize> = BTreeMap::new();
    let mut color_freq: BTreeMap<String, usize> = BTreeMap::new();
    for asset in &live {
        *formats.entry(asset.asset_type.to_uppercase()).or_insert(0) += 1;
        for hex in &asset.colors {
            let norm = hex.trim().to_uppercase();
            if norm.starts_with('#') && norm.len() == 7 {
                *color_freq.entry(norm).or_insert(0) += 1;
            }
        }
    }

    let mut top_colors: Vec<(String, usize)> = color_freq.into_iter().collect();
    top_colors.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    top_colors.truncate(12);

    json!({
        "vaultPath": state.sync.vault_path,
        "totalAssets": live.len(),
        "trashedAssets": trashed_count,
        "bookmarkedAssets": bookmarked_count,
        "uncategorizedAssets": uncategorized_count,
        "collectionCount": state.collections.len(),
        "formats": formats,
        "topColors": top_colors.into_iter().map(|(hex, count)| json!({ "hex": hex, "count": count })).collect::<Vec<_>>(),
        "collections": build_collections_list(state)
    })
}

fn build_collections_list(state: &VaultState) -> Value {
    let live: Vec<&Asset> = state.assets.iter().filter(|a| !a.trashed).collect();
    let rows: Vec<Value> = state
        .collections
        .iter()
        .map(|col| {
            let direct_count = live.iter().filter(|a| a.folder == col.name).count();
            let group_count = live
                .iter()
                .filter(|a| a.folder == col.name || a.collection_group == col.name)
                .count();
            json!({
                "id": col.id,
                "name": col.name,
                "parent": col.parent,
                "icon": col.icon,
                "sortOrder": col.sort_order,
                "directAssetCount": direct_count,
                "totalAssetCount": group_count
            })
        })
        .collect();
    json!(rows)
}

fn filter_assets(state: &VaultState, args: &Value) -> Value {
    let folder = args.get("folder").and_then(|v| v.as_str()).map(str::trim);
    let query = args
        .get("query")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let bookmarked = args.get("bookmarked").and_then(|v| v.as_bool());
    let asset_type = args
        .get("assetType")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty());
    let include_trashed = args
        .get("includeTrashed")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || matches!(folder, Some(f) if f.eq_ignore_ascii_case("Trash"));
    let limit = args
        .get("limit")
        .and_then(|v| v.as_u64())
        .unwrap_or(50)
        .clamp(1, 500) as usize;
    let offset = args.get("offset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;

    let mut matched: Vec<&Asset> = state
        .assets
        .iter()
        .filter(|a| {
            if !include_trashed && a.trashed {
                return false;
            }
            if let Some(f) = folder {
                if !f.is_empty() && !f.eq_ignore_ascii_case("All Assets") {
                    if f.eq_ignore_ascii_case("Trash") {
                        if !a.trashed {
                            return false;
                        }
                    } else if f.eq_ignore_ascii_case("Bookmarks") {
                        if !a.bookmarked {
                            return false;
                        }
                    } else if f.eq_ignore_ascii_case("Uncategorized") {
                        if !a.folder.is_empty() {
                            return false;
                        }
                    } else if !a.folder.eq_ignore_ascii_case(f)
                        && !a.collection_group.eq_ignore_ascii_case(f)
                    {
                        return false;
                    }
                }
            }
            if let Some(bm) = bookmarked {
                if a.bookmarked != bm {
                    return false;
                }
            }
            if let Some(ref ty) = asset_type {
                if ty == "VIDEO" {
                    if !is_video(&a.asset_type, &a.filename) {
                        return false;
                    }
                } else if ty == "IMAGE" {
                    if !is_raster_image(&a.asset_type, &a.filename)
                        && !a.asset_type.eq_ignore_ascii_case("SVG")
                    {
                        return false;
                    }
                } else if !a.asset_type.eq_ignore_ascii_case(ty) {
                    return false;
                }
            }
            if let Some(ref q) = query {
                let hay = format!(
                    "{} {} {} {} {} {} {} {} {}",
                    a.title,
                    a.filename,
                    a.url,
                    a.folder,
                    a.collection_group,
                    a.asset_type,
                    a.notes,
                    a.tags.join(" "),
                    a.colors.join(" ")
                )
                .to_ascii_lowercase();
                if !hay.contains(q) {
                    return false;
                }
            }
            true
        })
        .collect();

    let total = matched.len();
    let slice: Vec<Value> = matched
        .drain(..)
        .skip(offset)
        .take(limit)
        .map(|a| {
            json!({
                "id": a.id,
                "title": a.title,
                "filename": a.filename,
                "filePath": a.file_path,
                "posterUrl": a.poster_url,
                "sourceUrl": a.url,
                "dimensions": a.dimensions,
                "size": a.size,
                "assetType": a.asset_type,
                "duration": a.duration,
                "imported": a.imported,
                "folder": a.folder,
                "collectionGroup": a.collection_group,
                "colors": a.colors,
                "tone": a.tone,
                "bookmarked": a.bookmarked,
                "trashed": a.trashed,
                "tags": a.tags,
                "resourceUri": format!("linen://asset/{}", a.id)
            })
        })
        .collect();

    json!({
        "total": total,
        "offset": offset,
        "limit": limit,
        "returned": slice.len(),
        "assets": slice
    })
}

fn search_assets_by_color(
    state: &VaultState,
    hex: &str,
    threshold: f64,
    limit: usize,
) -> Result<Value, String> {
    let target = parse_hex_rgb(hex)
        .ok_or_else(|| format!("Invalid hex color: {hex}. Expected format like #6DB8DF."))?;
    let mut hits: Vec<(f64, &Asset)> = state
        .assets
        .iter()
        .filter(|a| !a.trashed)
        .filter_map(|a| {
            let best = a
                .colors
                .iter()
                .filter_map(|c| parse_hex_rgb(c))
                .map(|rgb| rgb_distance(target, rgb))
                .fold(f64::INFINITY, f64::min);
            if best <= threshold {
                Some((best, a))
            } else {
                None
            }
        })
        .collect();

    hits.sort_by(|a, b| a.0.total_cmp(&b.0));
    let total = hits.len();
    let results: Vec<Value> = hits
        .into_iter()
        .take(limit)
        .map(|(dist, a)| {
            json!({
                "distance": (dist * 10.0).round() / 10.0,
                "id": a.id,
                "title": a.title,
                "filename": a.filename,
                "filePath": a.file_path,
                "folder": a.folder,
                "assetType": a.asset_type,
                "colors": a.colors,
                "sourceUrl": a.url,
                "resourceUri": format!("linen://asset/{}", a.id)
            })
        })
        .collect();

    Ok(json!({
        "targetHex": hex.trim().to_uppercase(),
        "threshold": threshold,
        "total": total,
        "returned": results.len(),
        "assets": results
    }))
}

fn lookup_asset(db: &VaultDb, needle: &str) -> rusqlite::Result<Option<Asset>> {
    // Keep primary-key lookups indexed and preserve filename fallback in gallery order.
    if let Some(asset) = db.asset_by_id(needle)? {
        return Ok(Some(asset));
    }
    let id = db.conn.query_row(
        "SELECT id FROM assets WHERE filename = ?1 COLLATE NOCASE
         ORDER BY sort_index ASC, imported DESC LIMIT 1",
        [needle],
        |row| row.get::<_, String>(0),
    ).optional()?;
    match id {
        Some(id) => db.asset_by_id(&id),
        None => Ok(None),
    }
}

fn find_asset<'a>(assets: &'a [Asset], id_or_filename: &str) -> Option<&'a Asset> {
    let needle = id_or_filename.trim();
    assets
        .iter()
        .find(|a| a.id == needle)
        .or_else(|| assets.iter().find(|a| a.filename.eq_ignore_ascii_case(needle)))
}

fn parse_hex_rgb(raw: &str) -> Option<(f64, f64, f64)> {
    let clean = raw.trim().trim_start_matches('#');
    if clean.len() != 6 || !clean.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let r = u8::from_str_radix(&clean[0..2], 16).ok()? as f64;
    let g = u8::from_str_radix(&clean[2..4], 16).ok()? as f64;
    let b = u8::from_str_radix(&clean[4..6], 16).ok()? as f64;
    Some((r, g, b))
}

fn rgb_distance(a: (f64, f64, f64), b: (f64, f64, f64)) -> f64 {
    let dr = a.0 - b.0;
    let dg = a.1 - b.1;
    let db = a.2 - b.2;
    (dr * dr + dg * dg + db * db).sqrt()
}

fn is_raster_image(asset_type: &str, filename: &str) -> bool {
    let ext = asset_type.to_ascii_uppercase();
    if matches!(ext.as_str(), "JPG" | "JPEG" | "PNG" | "WEBP" | "GIF") {
        return true;
    }
    let lower = filename.to_ascii_lowercase();
    lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".png")
        || lower.ends_with(".webp")
        || lower.ends_with(".gif")
}

fn is_video(asset_type: &str, filename: &str) -> bool {
    let ext = asset_type.to_ascii_uppercase();
    if matches!(ext.as_str(), "MP4" | "MOV" | "WEBM" | "M4V") {
        return true;
    }
    let lower = filename.to_ascii_lowercase();
    lower.ends_with(".mp4")
        || lower.ends_with(".mov")
        || lower.ends_with(".webm")
        || lower.ends_with(".m4v")
}

fn is_text_like(asset_type: &str, filename: &str) -> bool {
    let ext = asset_type.to_ascii_uppercase();
    if matches!(ext.as_str(), "SVG" | "JSON" | "TXT" | "MD" | "CSS" | "HTML" | "XML") {
        return true;
    }
    let lower = filename.to_ascii_lowercase();
    lower.ends_with(".svg")
        || lower.ends_with(".json")
        || lower.ends_with(".txt")
        || lower.ends_with(".md")
}

fn mime_for_asset_type(asset_type: &str, filename: &str) -> &'static str {
    let ext = asset_type.to_ascii_uppercase();
    match ext.as_str() {
        "JPG" | "JPEG" => "image/jpeg",
        "PNG" => "image/png",
        "WEBP" => "image/webp",
        "GIF" => "image/gif",
        "SVG" => "image/svg+xml",
        "MP4" | "M4V" => "video/mp4",
        "MOV" => "video/quicktime",
        "WEBM" => "video/webm",
        "PDF" => "application/pdf",
        "JSON" => "application/json",
        _ => {
            let lower = filename.to_ascii_lowercase();
            if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
                "image/jpeg"
            } else if lower.ends_with(".png") {
                "image/png"
            } else if lower.ends_with(".webp") {
                "image/webp"
            } else if lower.ends_with(".gif") {
                "image/gif"
            } else if lower.ends_with(".svg") {
                "image/svg+xml"
            } else if lower.ends_with(".mp4") || lower.ends_with(".m4v") {
                "video/mp4"
            } else if lower.ends_with(".mov") {
                "video/quicktime"
            } else if lower.ends_with(".webm") {
                "video/webm"
            } else {
                "application/octet-stream"
            }
        }
    }
}

fn encode_image_for_mcp(
    path: &Path,
    asset_type: &str,
    max_dim: u32,
) -> Result<(String, &'static str, bool), String> {
    let raw = fs::read(path).map_err(|e| format!("Failed reading image file: {e}"))?;
    let raw_mime = mime_for_asset_type(
        asset_type,
        path.file_name().and_then(|n| n.to_str()).unwrap_or(""),
    );

    if let Ok(img) = image::load_from_memory(&raw) {
        let (w, h) = (img.width(), img.height());
        let needs_resize = w > max_dim || h > max_dim || raw.len() > MAX_INLINE_IMAGE_BYTES;
        if !needs_resize {
            return Ok((base64_encode(&raw), raw_mime, false));
        }

        let resized = if w > max_dim || h > max_dim {
            img.resize(max_dim, max_dim, FilterType::Triangle)
        } else {
            img
        };

        let mut buf = Vec::new();
        if raw_mime == "image/png" && resized.color().has_alpha() {
            let mut cursor = io::Cursor::new(&mut buf);
            resized
                .write_to(&mut cursor, image::ImageFormat::Png)
                .map_err(|e| format!("Failed encoding resized PNG: {e}"))?;
            if buf.len() <= MAX_INLINE_IMAGE_BYTES {
                return Ok((base64_encode(&buf), "image/png", true));
            }
            buf.clear();
        }

        let rgb = resized.to_rgb8();
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 85);
        encoder
            .encode_image(&rgb)
            .map_err(|e| format!("Failed encoding resized JPEG: {e}"))?;
        return Ok((base64_encode(&buf), "image/jpeg", true));
    }

    if raw.len() <= MAX_INLINE_IMAGE_BYTES {
        return Ok((base64_encode(&raw), raw_mime, false));
    }
    Err("Image file is too large and could not be decoded for resizing".to_string())
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{ImportBytesRequest, VaultDb};

    fn tiny_png_bytes() -> Vec<u8> {
        let img = image::RgbaImage::from_pixel(4, 4, image::Rgba([109, 184, 223, 255]));
        let mut buf = Vec::new();
        let mut cursor = io::Cursor::new(&mut buf);
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut cursor, image::ImageFormat::Png)
            .unwrap();
        buf
    }

    #[test]
    fn base64_encodes_rfc4648_vectors() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn mcp_initialize_tools_resources_and_image_read() {
        let tmp = std::env::temp_dir().join(format!("linen_mcp_test_{}", uuid::Uuid::new_v4()));
        let mut db = VaultDb::open(tmp.clone(), None).unwrap();
        let png = tiny_png_bytes();
        let (asset, _) = db
            .import_bytes(ImportBytesRequest {
                bytes: &png,
                orig_name: "sky-study.png",
                ext_upper: "PNG",
                custom_title: Some("Sky Study"),
                custom_notes: Some("Blue editorial light"),
                source_url: Some("https://details.so/inspo/sky"),
                poster_bytes: None,
                folder: "Architecture",
                extra_tags: &[],
                width_hint: None,
                height_hint: None,
                duration_hint: None,
            })
            .unwrap();
        drop(db);

        let server = McpServer::new(tmp.clone());
        let by_filename = server.load_asset(" SKY-STUDY.PNG ").unwrap();
        assert_eq!(by_filename.id, asset.id);
        assert_eq!(by_filename.tags, asset.tags);
        assert!(server.load_asset("missing").is_err());

        // 1. Initialize
        let init = server
            .handle_message(&json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": { "protocolVersion": "2025-03-26" }
            }))
            .unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(init["result"]["serverInfo"]["name"], "linen");

        // 2. Tools list
        let tools = server
            .handle_message(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
            .unwrap();
        let tool_names: Vec<&str> = tools["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["name"].as_str())
            .collect();
        assert!(tool_names.contains(&"read_asset_file"));
        assert!(tool_names.contains(&"list_assets"));
        assert!(tool_names.contains(&"search_by_color"));

        // 3. List assets filtered by query
        let listed = server
            .handle_message(&json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "list_assets",
                    "arguments": { "query": "Sky Study" }
                }
            }))
            .unwrap();
        let payload: Value =
            serde_json::from_str(listed["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(payload["total"], 1);
        assert_eq!(payload["assets"][0]["id"], asset.id);

        // 4. Search by color matches the imported blue PNG
        let target_hex = asset
            .colors
            .first()
            .cloned()
            .unwrap_or_else(|| "#6DB8DF".to_string());
        let color_hits = server
            .handle_message(&json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "search_by_color",
                    "arguments": { "hex": target_hex, "threshold": 40 }
                }
            }))
            .unwrap();
        let color_payload: Value = serde_json::from_str(
            color_hits["result"]["content"][0]["text"].as_str().unwrap(),
        )
        .unwrap();
        assert!(color_payload["total"].as_u64().unwrap() >= 1);
        assert_eq!(color_payload["assets"][0]["id"], asset.id);

        // 5. Read asset file returns metadata text + base64 image block
        let read = server
            .handle_message(&json!({
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "read_asset_file",
                    "arguments": { "id": asset.id }
                }
            }))
            .unwrap();
        let blocks = read["result"]["content"].as_array().unwrap();
        assert_eq!(blocks.len(), 2);
        assert_eq!(blocks[0]["type"], "text");
        assert_eq!(blocks[1]["type"], "image");
        assert_eq!(blocks[1]["mimeType"], "image/png");
        assert!(!blocks[1]["data"].as_str().unwrap().is_empty());

        // 6. Resource read returns blob
        let res_read = server
            .handle_message(&json!({
                "jsonrpc": "2.0",
                "id": 6,
                "method": "resources/read",
                "params": { "uri": format!("linen://asset/{}", asset.id) }
            }))
            .unwrap();
        assert_eq!(res_read["result"]["contents"][0]["mimeType"], "image/png");
        assert!(!res_read["result"]["contents"][0]["blob"]
            .as_str()
            .unwrap()
            .is_empty());

        // 7. Path traversal & vault-root DB read rejection
        assert!(server.resolve_safe_vault_path("/etc/passwd").is_err());
        assert!(server.resolve_safe_vault_path("vault.db").is_err());
        assert!(server
            .resolve_safe_vault_path(&tmp.join("vault.db").to_string_lossy())
            .is_err());

        let _ = fs::remove_dir_all(&tmp);
    }
}
