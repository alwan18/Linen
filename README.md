# Kestrel (Fluid Edition)

Personal macOS visual asset manager built with **Rust (Tauri v2)** + **React + TypeScript**, implementing the locked **Kestrel Apple Design System (v2.0)**.

## Features

- **Native Rust + SQLite Vault (`src-tauri/src/db.rs`)**: Stores asset metadata, custom tags, ratings, collections, and SHA-256 content hashes in `vault.db` alongside your files in `assets/`.
- **Real File Import & Dominant Color Extraction (`src-tauri/src/color.rs`)**: Import images (`.jpg`, `.png`, `.webp`, `.gif`), videos (`.mp4`, `.mov`, `.webm`), vectors (`.svg`), and design files (`.fig`, `.sketch`, `.paper`, `.pdf`) via `⌘O`, the `+` button, or native macOS drag-and-drop. Automatically extracts image dimensions and a 6-swatch dominant color palette in Rust.
- **Google Drive Sync**: Click **Kestrel Vault** or **Vault · Synced** in the sidebar to auto-detect your macOS Google Drive Desktop folder (`~/Library/CloudStorage/GoogleDrive-.../My Drive/Kestrel Vault`) or choose any synced folder. Writes a portable `kestrel-vault.json` manifest on sync.
- **Fluid Edition Apple UI**:
  - Pure monochrome Dark Mode & Light Mode (`T`), luminous frosted glass capsules, continuous `Follow` sidebar highlight, FLIP masonry grid density slider, and auto-sized scrollbar-free notes.
  - **Fluid Lightbox**: Single-click any card for shared-element `Fly` thumbnail launch, spring-driven parent depth recession, and momentum drag-down-to-dismiss (`Space` / `Esc` / `←` `→`).
  - **Command+K Visual Spotlight Grid (`⌘K`)**: Luminous frosted glass search modal with inline removable collection chips, `Tab`-cycled scopes (`Assets`, `Collections`, `Tags`, `Commands`), color/format filters, and direct `Fly` launch into the Lightbox.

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

## Running Rust Tests

```bash
export PATH="$HOME/.cargo/bin:$PATH"
cd src-tauri && cargo test
```
