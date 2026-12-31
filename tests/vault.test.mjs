import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

let browser;
let server;

before(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false } });
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome' });
});

after(async () => {
  await browser?.close();
  await server?.close();
});

async function openVault(t) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(7000);
  // Model two copies of one vault. An asset ID alone cannot distinguish them.
  await page.addInitScript(() => {
    const asset = {
      id: 'shared', title: 'Sample', assetType: 'SVG', filename: 'sample.svg',
      filePath: 'assets/sample.svg', imported: '2026/01/01 10:00', tags: [], colors: [],
      dimensions: 'Vector', folder: '', notes: '', url: '', collectionGroup: '',
      trashed: false, bookmarked: false,
    };
    let vault = 'A';
    let imported = false;
    const sync = () => ({
      vaultPath: '/vault/' + vault, vaultSession: 'session-' + vault,
      totalAssets: imported ? 1 : 0, lastSyncedLabel: 'Never',
    });
    const collections = ['Original', 'Destination'].map((name, sortOrder) => ({
      id: name, name, icon: 'folder', sortOrder,
    }));
    const state = () => ({ assets: imported ? [asset] : [], collections, sync: sync(), theme: 'dark' });
    window.commands = [];
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => 1,
      unregisterCallback() {},
      convertFileSrc: () => 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
      async invoke(command, args) {
        window.commands.push({ vault, command, args });
        if (command === 'get_vault_state') return state();
        if (command === 'get_mcp_config') {
          const vaultPath = sync().vaultPath;
          const server = { command: '/app/linen-mcp', args: ['--vault', vaultPath] };
          return {
            binaryBuilt: !!window.hasMcpServer, vaultPath,
            configJson: JSON.stringify({ mcpServers: { linen: server } }),
          };
        }
        if (command === 'plugin:dialog|open') return args.options.directory ? '/vault/B' : ['sample.svg'];
        if (command === 'switch_vault_folder') {
          vault = 'B';
          return state();
        }
        if (command === 'rename_collection' || command === 'delete_collection') {
          return { value: null, sync: { Ok: sync() } };
        }
        if (command === 'update_assets') {
          if (window.rejectUpdate) throw new Error('Batch failed');
          return { value: null, sync: { Ok: sync() } };
        }
        if (command === 'delete_assets_permanently') {
          const value = { deleted: 1, cleanupErrors: ['Could not remove sample.svg'] };
          return { value, sync: { Ok: sync() } };
        }
        if (command === 'sync_vault_now') return sync();
        if (command === 'import_files' || command === 'import_from_url') {
          if (window.startFolder) asset.folder = asset.collectionGroup = window.startFolder;
          const result = { asset: window.importAsset ?? asset, duplicate: imported, sourceSite: 'Test' };
          imported = true;
          const value = command === 'import_files' ? { results: [result], errors: [] } : result;
          return { value, sync: result.duplicate ? null : window.failExport ? { Err: 'Disk full' } : { Ok: sync() } };
        }
        return 1;
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.getByText('No assets in All Assets').waitFor();
  return page;
}

test('a gallery video stops on blur and scroll until the pointer moves again', async (t) => {
  const page = await openVault(t);
  await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const poster = canvas.toDataURL();
    window.importAsset = {
      id: 'video', title: 'Preview', assetType: 'MP4', filename: 'preview.mp4',
      filePath: 'preview.mp4', posterUrl: poster, dimensions: '300×150',
      imported: '2026/01/01 10:00', folder: '', tags: [], colors: [],
    };
    // Hold the video request pending so the test also covers leaving during loading.
    window.__TAURI_INTERNALS__.convertFileSrc = () => '/preview.mp4';
  });
  await page.route('**/preview.mp4', () => {});
  await page.keyboard.press('Meta+o');
  const card = page.locator('article[data-asset-id="video"]');
  const poster = await card.locator('img').elementHandle();
  for (const event of ['blur', 'scroll']) {
    await page.mouse.move(1, 1);
    await card.hover();
    await card.locator('video').waitFor({ state: 'attached' });
    await page.evaluate(type => {
      const target = type === 'blur' ? window : document;
      target.dispatchEvent(new Event(type));
    }, event);
    await card.locator('video').waitFor({ state: 'detached' });
    assert.ok(await poster.evaluate(image => image.isConnected));
  }
});

test('undo after changing vaults cannot delete the matching asset in the new vault', async (t) => {
  const page = await openVault(t);
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', 'https://example.com/sample.svg');
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data }));
  });
  await page.getByText('Undo', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Open Linen Vault profile menu' }).click();
  await page.getByText('Choose folder', { exact: true }).click();
  await page.getByText('Switched Linen Vault folder').waitFor();
  await page.keyboard.press('Meta+z');
  const calls = await page.evaluate(() => window.commands);
  assert.equal(calls.find(c => c.command === 'import_from_url').args.vaultSession, 'session-A');
  assert.equal(calls.some(c => c.command.startsWith('delete_asset')), false);
  assert.equal(await page.locator('.toolbar-count').innerText(), '1');
});

test('MCP setup offers retry before exposing a config for the active vault', async (t) => {
  const page = await openVault(t);
  await page.evaluate(() => { location.hash = 'mcp'; });
  await page.getByText(/couldn’t find an executable MCP server/).waitFor();
  const copy = page.getByRole('button', { name: 'Copy config' });
  assert.equal(await copy.count(), 0);
  await page.evaluate(() => { window.hasMcpServer = true; });
  await page.getByRole('button', { name: 'Retry' }).click();
  await copy.waitFor();
  await page.getByText('Read-only access to /vault/A').waitFor();
  await page.locator('.mcp-disclosure').click();
  const config = JSON.parse(await page.locator('.mcp-config-code').innerText());
  assert.deepEqual(config.mcpServers.linen.args, ['--vault', '/vault/A']);
});

test('reimporting a native file leaves a single gallery item', async (t) => {
  const page = await openVault(t);
  await page.keyboard.press('Meta+o');
  await page.getByText('Undo', { exact: true }).waitFor();
  await page.keyboard.press('Meta+o');
  await page.getByText('Already in your vault').waitFor();
  assert.equal(await page.locator('.toolbar-count').innerText(), '1');
});

for (const action of ['rename', 'delete']) {
  test(`undo a move after a collection ${action} uses a valid destination`, async (t) => {
    const page = await openVault(t);
    await page.evaluate(() => { window.startFolder = 'Original'; });
    await page.keyboard.press('Meta+o');
    await page.getByText('Undo', { exact: true }).waitFor();
    await page.getByText('Destination', { exact: true }).evaluate((target) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData('application/x-linen-assets', JSON.stringify(['shared']));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
    });
    await page.getByText('Moved to Destination').waitFor();
    await page.getByText('Original', { exact: true }).click({ button: 'right' });
    if (action === 'rename') {
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      const input = page.getByRole('textbox', { name: 'Rename Original' });
      await input.fill('Updated');
      await input.press('Enter');
      await page.getByText('Renamed to "Updated"').waitFor();
    } else {
      await page.getByRole('menuitem', { name: 'Delete Collection' }).click();
      await page.getByRole('button', { name: 'Delete Collection' }).click();
      await page.getByText(/Deleted "Original"/).waitFor();
    }
    await page.keyboard.press('Meta+z');
    await page.getByText('Undid move to Destination').waitFor();
    const patch = await page.evaluate(() => window.commands.filter(c => c.command === 'update_assets').at(-1).args.payloads[0]);
    const expected = action === 'rename' ? 'Updated' : '';
    assert.deepEqual(patch, { id: 'shared', folder: expected, collectionGroup: expected });
  });
}

test('a failed export keeps the import and offers a retry', async (t) => {
  const page = await openVault(t);
  await page.evaluate(() => { window.failExport = true; });
  await page.keyboard.press('Meta+o');
  await page.getByRole('alert').getByText('Retry').waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.toolbar-count').innerText(), '1');
  await page.getByText('Retry', { exact: true }).click();
  await page.getByText('Linen Vault synced').waitFor();
});

test('failed trash leaves selection intact and a retry can be undone', async (t) => {
  const page = await openVault(t);
  await page.keyboard.press('Meta+o');
  await page.getByText('Undo', { exact: true }).waitFor();
  await page.evaluate(() => { window.rejectUpdate = true; });
  await page.keyboard.press('Meta+a');
  await page.keyboard.press('Backspace');
  await page.getByText('Failed to update Trash state').waitFor();
  assert.equal(await page.locator('.toolbar-count').innerText(), '1');
  await page.evaluate(() => { window.rejectUpdate = false; });
  await page.keyboard.press('Backspace');
  await page.getByText('Moved to Trash', { exact: true }).waitFor();
  assert.equal(await page.locator('.toolbar-count').innerText(), '0');
  await page.keyboard.press('Meta+z');
  await page.getByText('Undid move to Trash').waitFor();
  assert.equal(await page.locator('.toolbar-count').innerText(), '1');
  await page.keyboard.press('Meta+z');
  await page.getByText(/Could not remove sample.svg/).waitFor();
  await page.keyboard.press('Meta+z');
  const deletes = await page.evaluate(() => window.commands.filter(c => c.command === 'delete_assets_permanently'));
  assert.equal(deletes.length, 1);
});
