# Kestrel

Personal macOS visual asset manager built with **Tauri v2**, **Rust**, **SQLite**, **React**, and **TypeScript**.

## Features

- **Native Rust + SQLite Vault (`src-tauri/src/db.rs`)**: Stores asset metadata, poster thumbnails, custom tags, ratings, nested collections, and SHA-256 content hashes in `vault.db` alongside local files in `assets/`.
- **Universal URL Capture (`src-tauri/src/ingest.rs`, `vite.config.ts`)**: Paste or import links from Pinterest, Cosmos, Savee, Designeer, Recent, Details.so, direct image/video URLs, and general web pages (OpenGraph, JSON-LD, inline HTML5 video, and hero image fallback) with SSRF protection, safe redirect validation, and real dimension and duration metadata extraction.
- **Clipboard Paste & Local Import (`src-tauri/src/color.rs`)**: Import images (`.jpg`, `.png`, `.webp`, `.gif`), videos (`.mp4`, `.mov`, `.webm`), vectors (`.svg`), and design files (`.fig`, `.sketch`, `.paper`, `.pdf`) via `⌘O`, clipboard paste (preserving named filenames when present), the `+` button, or drag-and-drop. Automatically extracts image dimensions and a 6-swatch dominant color palette in Rust.
- **Savee-Style Multi-Select**: Select multiple cards in the masonry grid for batch collection moves, tagging, trash, or multi-file reveal in Finder (`open -R`).
- **Local Folder Vault**: Switch to any local vault folder with portable `kestrel-vault.json` manifest exports.
- **Read-Only MCP Server (`kestrel-mcp`)**: Local `stdio` JSON-RPC 2.0 server letting AI tools (Antigravity, Claude Desktop, Cursor, Claude Code) read vault collections, metadata, colors, source URLs, SVG/text content, and actual image or video poster previews safely.
- **Monochrome Apple UI**:
  - Dark Mode and Light Mode (`T`), translucent glass surfaces, continuous sidebar highlight, and nested collections with a lazy Lucide icon picker.
  - **Centered Inline Expanding Search**: Live filtering across titles, tags, notes, source URLs, colors, and formats without leaving the canvas.
  - **Inline Apple Sliders**: Smooth masonry density and corner radius controls with discrete `0, 4, 8, 16, 24` radius stops.
  - **Framed Stage Lightbox**: Single-click any card for a shared-element thumbnail transition, keyboard navigation (`Space`, `Esc`, `←`, `→`), video playback with persisted poster thumbnails, and momentum drag-down to dismiss.

## Running Locally

```bash
export PATH="$HOME/.cargo/bin:$PATH"
npm install
npm run tauri dev
```

## Building a Native macOS `.app` / `.dmg`

```bash
export PATH="$HOME/.cargo/bin:$PATH"
npm run tauri build
```

## MCP Server (AI Access)

Build the standalone read-only `kestrel-mcp` binary:

```bash
export PATH="$HOME/.cargo/bin:$PATH"
npm run build:mcp
```

Add the generated config from **Profile & settings -> AI & MCP -> Copy Config** to your MCP client:

```json
{
  "mcpServers": {
    "kestrel": {
      "command": "/path/to/kestrel-app/src-tauri/target/release/kestrel-mcp",
      "args": ["--vault", "/Users/you/Kestrel Vault"]
    }
  }
}
```

### Tools
- `get_vault_summary`: Vault path, asset counts, format breakdown, top palette colors, and collections.
- `list_collections`: All collections and sub-collections with direct and group asset counts.
- `list_assets`: Filter by `folder`, `query`, `bookmarked`, `assetType`, `includeTrashed`, `limit`, and `offset`.
- `search_by_color`: Match assets closest to a target hex color.
- `get_asset`: Full metadata, source URL, palette, dimensions, and canonical local file path.
- `read_asset_file`: Returns metadata plus inline image (or video poster) data for vision models, or UTF-8 text for SVG/text files.

### Resources
- `kestrel://vault/summary`
- `kestrel://vault/collections`
- `kestrel://asset/{id}`
- `kestrel://asset/{id}/metadata`

## Running Rust Checks and Tests

```bash
export PATH="$HOME/.cargo/bin:$PATH"
cd src-tauri && cargo test && cargo clippy --all-targets
```
