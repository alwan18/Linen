# Linen

**A free, open-source visual reference vault for macOS.** Save images, clips, and design files in a folder you control. Organize them into collections and find them again by keyword or color.

![Linen in light mode, with a sidebar of collections and a masonry gallery of visual references](docs/images/linen-gallery.jpg)

[Build Linen](#build-linen-on-macos) · [Connect an AI agent](#connect-an-ai-agent) · [Back up your vault](#back-up-and-restore-a-vault)

## What you can do

- **Capture references.** Drop in local files, paste from the clipboard, or open **Add → Import from URL** to save supported images and videos from the web.
- **Build a library.** Group references into nested collections, bookmark favorites, and move several items at once.
- **Find a look again.** Search by keyword or select a swatch to find assets with similar colors. Open an image to see and copy colors from its extracted palette.
- **Review visuals.** Browse a masonry gallery in light or dark mode, hover to preview videos, and open references in the full-screen lightbox.
- **Connect an agent.** Give an MCP-compatible client read-only access to the vault you choose.

## Build Linen on macOS

Linen targets macOS 13 or later. Install Node.js with npm, stable Rust with Cargo, and the Xcode Command Line Tools. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/#macos) for platform setup.

```sh
git clone https://github.com/alwan18/Linen.git
cd Linen
npm ci
npm run tauri build
```

Find **Linen.app** in `src-tauri/target/release/bundle/macos/` and the disk image in `src-tauri/target/release/bundle/dmg/`.

Run `npm run tauri dev` to develop with the native vault. Run `npm run dev` to preview the interface in a browser at [localhost:1420](http://localhost:1420/). Use the native app to test local vault operations.

## Connect an AI agent

Linen includes a local Model Context Protocol (MCP) server. A connected client can list collections, search by color, read metadata, and retrieve supported previews. The server reads the vault path in its configuration.

1. Open **Profile & settings → AI & MCP** in the Mac app.
2. Select Claude Desktop, Claude Code, Cursor, Antigravity, or **Other agents** for a client that supports local stdio servers.
3. Click **Copy config** and merge the `linen` entry into your client's configuration. Follow the restart or approval instructions shown for that client.
4. In a new chat, try “Find images with a deep blue palette.”

If you use the development app and the setup can't find the server, run `npm run build:mcp` and click **Retry**. After switching vault folders, copy the updated configuration and reload the client. You can inspect the setup screen in the [browser preview](http://localhost:1420/#mcp) while the dev server is running.

| Tool | Use it to |
| --- | --- |
| `get_vault_summary` | Get asset counts, formats, and common colors |
| `list_collections` | Browse the collection hierarchy |
| `list_assets` | Filter assets by collection, query, bookmark status, or type |
| `search_by_color` | Find assets close to a hex color |
| `get_asset` | Read an asset's metadata and local path |
| `read_asset_file` | Read supported content, such as an image or video poster |

## Back up and restore a vault

Linen uses `~/Linen Vault` by default. Pick another location with **Profile & settings → Choose Folder…**. The folder holds your media in `assets/`, library data in `vault.db`, and a portable metadata export in `linen-vault.json` when exported.

1. Check **Manifest export** in **Profile & settings**. If it says **Pending** or **Never**, choose **Sync Now** and wait for a timestamp. This writes a snapshot to the vault folder.
2. Back up `linen-vault.json` and the matching `assets/` directory together. The JSON describes your library and references those media files.
3. To restore, copy both into a new folder and open it with **Choose Folder…**. Linen rebuilds the database when the folder has no existing library tables. If restore reports a missing file, recover it from your backup and try again.

A failed export leaves committed edits in the local database.

## Develop and contribute

Linen uses Tauri, Rust, and SQLite for the desktop vault and React with TypeScript for the interface. Fork the repository to customize it or open an issue to share a bug or idea. [Issues](https://github.com/alwan18/Linen/issues) · [Pull requests](https://github.com/alwan18/Linen/pulls)

Run the checks from the project root after `npm ci`. Browser tests use Google Chrome and simulate the desktop bridge. Rust tests use temporary vaults.

```sh
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

## License

Linen is free to use, modify, and share under the [MIT License](LICENSE).
