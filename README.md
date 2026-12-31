# Linen

Personal, open-source macOS visual asset vault built with **Tauri v2**, **Rust**, **SQLite**, **React**, and **TypeScript**.

Linen is free and open source. Anyone can download, use, modify, and fork this repository for free.

## Open Source

- **Download & Use for Free:** Clone the repository and build the native macOS `.app` or `.dmg` directly from source using the steps below.
- **Fork & Customize:** Fork [alwan18/Linen](https://github.com/alwan18/Linen) on GitHub to adapt features, themes, or workflows for your own needs.
- **Contribute:** Issues, bug reports, and pull requests are welcome.

```bash
git clone https://github.com/alwan18/Linen.git
cd Linen
```

## Features

- **Native Rust + SQLite Vault (`src-tauri/src/db.rs`)**: Stores asset metadata, poster thumbnails, custom tags, ratings, nested collections, and SHA-256 content hashes in `vault.db` alongside local files in `assets/`.
- **Universal URL Capture (`src-tauri/src/ingest.rs`, `vite.config.ts`)**: Paste or import links from Pinterest, Cosmos, Savee, Designeer, Recent, Details.so, direct image/video URLs, and general web pages (OpenGraph, JSON-LD, inline HTML5 video, and hero image fallback) with SSRF protection, safe redirect validation, and real dimension and duration metadata extraction.
- **Clipboard Paste & Local Import (`src-tauri/src/color.rs`)**: Import images (`.jpg`, `.png`, `.webp`, `.gif`), videos (`.mp4`, `.mov`, `.webm`), vectors (`.svg`), and design files (`.fig`, `.sketch`, `.paper`, `.pdf`) via `⌘O`, clipboard paste (preserving named filenames when present), the `+` button, or drag-and-drop. Automatically extracts image dimensions and a 6-swatch dominant color palette in Rust.
- **Savee-Style Multi-Select**: Select multiple cards in the masonry grid for batch collection moves, tagging, trash, or multi-file reveal in Finder (`open -R`).
- **Local Folder Vault**: Switch to any local vault folder with portable `linen-vault.json` manifest exports.
- **Read-Only MCP Server (`linen-mcp`)**: Local `stdio` JSON-RPC 2.0 server letting AI tools (Antigravity, Claude Desktop, Cursor, Claude Code) read vault collections, metadata, colors, source URLs, SVG/text content, and actual image or video poster previews safely.
- **Monochrome Apple UI**:
  - Dark Mode and Light Mode (`T`), translucent glass surfaces, continuous sidebar highlight, and nested collections with a lazy Lucide icon picker.
  - **Centered Inline Expanding Search**: Live filtering across titles, tags, notes, source URLs, colors, and formats without leaving the canvas.
  - **Inline Apple Sliders**: Smooth masonry density, padding, and corner radius controls with discrete `0, 4, 8, 16, 24` stops.
  - **Continuous Squircle Corners**: Native `corner-shape: squircle` on supporting engines plus a `superellipse(2)` SVG fallback for macOS WKWebView versions before Safari 27.3.
  - **Full-Viewport Lightbox**: Edge-to-edge distraction-free preview with zero overlay backdrop, keyboard navigation (`Space`, `Esc`, `←`, `→`), video playback with persisted poster thumbnails, related vault items below the stage, and a slide-over details drawer (`I`).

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

## Exporting and restoring a vault

Linen saves library changes in `vault.db` and exports a portable snapshot to `linen-vault.json`. Check **Profile & settings → Manifest export** before copying a vault. If it says **Pending**, choose **Sync Now** and wait for a timestamp. A failed export leaves committed edits in the local database.

To restore from a snapshot, copy `linen-vault.json` and the matching `assets/` directory into a new folder. Keep the original vault intact. Open the new folder with **Choose Folder…**. Linen rebuilds the database when the folder has no existing library tables. If a referenced file is missing, restore the file from your backup and open the folder again.

## MCP Server (AI Access)

Build the standalone read-only `linen-mcp` binary:

```bash
export PATH="$HOME/.cargo/bin:$PATH"
npm run build:mcp
```

Add the generated config from **Profile & settings -> AI & MCP -> Copy Config** to your MCP client:

```json
{
  "mcpServers": {
    "linen": {
      "command": "/path/to/Linen/src-tauri/target/release/linen-mcp",
      "args": ["--vault", "/Users/you/Linen Vault"]
    }
  }
}
```

The configuration points to one vault. After switching folders, copy the updated configuration into your agent and restart it. The browser preview at [AI & MCP](http://localhost:1420/#mcp) shows sample paths when `npm run dev` is running.

### Tools
- `get_vault_summary`: Vault path, asset counts, format breakdown, top palette colors, and collections.
- `list_collections`: All collections and sub-collections with direct and group asset counts.
- `list_assets`: Filter by `folder`, `query`, `bookmarked`, `assetType`, `includeTrashed`, `limit`, and `offset`.
- `search_by_color`: Match assets closest to a target hex color.
- `get_asset`: Full metadata, source URL, palette, dimensions, and canonical local file path.
- `read_asset_file`: Returns metadata plus inline image (or video poster) data for vision models, or UTF-8 text for SVG/text files.

### Resources
- `linen://vault/summary`
- `linen://vault/collections`
- `linen://asset/{id}`
- `linen://asset/{id}/metadata`

## Running checks and tests

Run these commands from the project root after installing dependencies. The browser tests use a local Google Chrome installation and simulate the Tauri bridge. Rust tests use temporary vaults.

```bash
export PATH="$HOME/.cargo/bin:$PATH"
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```
