import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import type { Asset, AssetUpdatePayload, Collection, McpConfigInfo, SyncInfo, VaultState } from '../types';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function resolveAssetSrc(asset: Asset): string {
  if (isTauriRuntime() && asset.filePath) {
    try {
      return convertFileSrc(asset.filePath);
    } catch {
      // Fallback to bundled seed asset if convertFileSrc fails
    }
  }
  return asset.seedUrl || asset.filePath;
}

export function resolveAssetPoster(asset: Asset): string | null {
  const raw = asset.posterUrl;
  if (!raw) return null;
  if (/^(https?:|data:|blob:|asset:|\/api\/)/i.test(raw)) return raw;
  if (isTauriRuntime()) {
    try {
      return convertFileSrc(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

const FALLBACK_COLLECTIONS: Collection[] = [];
const FALLBACK_ASSETS: Asset[] = [];

export interface IngestResult {
  asset: Asset;
  duplicate: boolean;
  sourceSite: string;
}

interface ResolvedUrlResponse {
  kind: 'video' | 'image';
  mediaUrl: string;
  posterUrl: string | null;
  title: string;
  notes: string;
  sourceUrl: string;
  sourceSite: string;
  ext: string;
  width: number | null;
  height: number | null;
  durationSec?: number | null;
}

function formatNowStamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatBytesBrowser(bytes: number): string {
  if (!bytes || bytes <= 0) return 'Web';
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function analyzeImageUrlInBrowser(
  imgSrc: string
): Promise<{ width: number; height: number; colors: string[] }> {
  return new Promise((resolve) => {
    const fallback = {
      width: 0,
      height: 0,
      colors: ['#27272A', '#52525B', '#A1A1AA', '#D4D4D8', '#71717A', '#18181C'],
    };
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const width = img.naturalWidth || 0;
      const height = img.naturalHeight || 0;
      try {
        const canvas = document.createElement('canvas');
        const size = 40;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve({ width, height, colors: fallback.colors });
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        const buckets = new Map<string, [number, number, number, number]>();
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 120) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const key = `${Math.floor(r / 28)},${Math.floor(g / 28)},${Math.floor(b / 28)}`;
          const entry = buckets.get(key) || [0, 0, 0, 0];
          entry[0] += 1;
          entry[1] += r;
          entry[2] += g;
          entry[3] += b;
          buckets.set(key, entry);
        }
        const ranked = [...buckets.values()]
          .map(([cnt, rs, gs, bs]) => ({
            cnt,
            r: Math.round(rs / cnt),
            g: Math.round(gs / cnt),
            b: Math.round(bs / cnt),
          }))
          .sort((a, b) => b.cnt - a.cnt);

        const chosen: Array<{ r: number; g: number; b: number }> = [];
        for (const c of ranked) {
          if (chosen.length >= 6) break;
          const distinct = chosen.every((p) => {
            const dr = c.r - p.r;
            const dg = c.g - p.g;
            const db = c.b - p.b;
            return dr * dr + dg * dg + db * db > 900;
          });
          if (distinct) chosen.push(c);
        }
        const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
        const colors = chosen.map((c) => `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`);
        while (colors.length < 6) colors.push(fallback.colors[colors.length]);
        resolve({ width, height, colors });
      } catch {
        resolve({ width, height, colors: fallback.colors });
      }
    };
    img.onerror = () => resolve(fallback);
    img.src = imgSrc;
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed reading clipboard image'));
    reader.readAsDataURL(blob);
  });
}

function resolveFallbackGroup(folder: string): string {
  if (!folder) return '';
  const hit = FALLBACK_COLLECTIONS.find((c) => c.name === folder || c.id === folder);
  return hit ? hit.parent || hit.name : folder;
}

export const vaultApi = {
  async loadState(): Promise<VaultState> {
    if (isTauriRuntime()) {
      return invoke<VaultState>('get_vault_state');
    }
    let savedIcons: Record<string, string> = {};
    try {
      const raw = localStorage.getItem('linen-collection-icons');
      if (raw) savedIcons = JSON.parse(raw) as Record<string, string>;
    } catch {
      // ignore storage errors
    }
    let savedTheme: 'dark' | 'light' = 'dark';
    try {
      const rawMode = localStorage.getItem('linen-theme-mode');
      if (rawMode === 'light' || rawMode === 'dark') {
        savedTheme = rawMode;
      } else {
        savedTheme = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
    } catch {
      // ignore storage errors
    }
    return {
      assets: FALLBACK_ASSETS.map((a) => ({ ...a, tags: [...a.tags], colors: [...a.colors] })),
      collections: FALLBACK_COLLECTIONS.map((c) => ({
        ...c,
        icon: savedIcons[c.id] || savedIcons[c.name] || c.icon,
      })),
      sync: {
        vaultPath: '~/Linen Vault',
        vaultSession: 'preview',
        lastSyncedLabel: 'Preview only',
        totalAssets: FALLBACK_ASSETS.length,
      },
      theme: savedTheme,
    };
  },

  async copyFile(assetId: string, filename: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('copy_file_to_clipboard', { assetId });
    } else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(filename);
    } else {
      throw new Error('Clipboard is unavailable in this browser context');
    }
  },

  async copyText(text: string): Promise<void> {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      throw new Error('Clipboard is unavailable in this browser context');
    }
  },

  async openAsset(assetId: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('open_asset_in_app', { assetId });
    }
  },

  async openExternalUrl(url: string): Promise<void> {
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed)) return;
    if (isTauriRuntime()) {
      await invoke('open_external_url', { url: trimmed });
    } else {
      window.open(trimmed, '_blank', 'noopener,noreferrer');
    }
  },

  async revealInFinder(assetId: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('reveal_asset_in_finder', { assetId });
    }
  },

  async revealAssetsInFinder(assetIds: string[]): Promise<void> {
    if (assetIds.length === 0) return;
    if (isTauriRuntime()) {
      await invoke('reveal_assets_in_finder', { assetIds });
    }
  },

  async getMcpConfig(vaultPathFallback = '~/Linen Vault'): Promise<McpConfigInfo> {
    if (isTauriRuntime()) {
      return invoke<McpConfigInfo>('get_mcp_config');
    }
    const binaryPath = '/Applications/Linen.app/Contents/MacOS/linen-mcp';
    const configJson = JSON.stringify(
      {
        mcpServers: {
          linen: {
            command: binaryPath,
            args: ['--vault', vaultPathFallback],
          },
        },
      },
      null,
      2
    );
    return {
      binaryPath,
      vaultPath: vaultPathFallback,
      configJson,
      binaryBuilt: true,
      warning: null,
    };
  },
};

export interface FileImports {
  results: IngestResult[];
  errors: string[];
}

interface DeleteResult {
  deleted: number;
  cleanupErrors: string[];
}

export type ExportStatus = { Ok: SyncInfo } | { Err: string };

export class VaultSession {
  constructor(
    private readonly id: string,
    private readonly onExport: (result: ExportStatus) => void
  ) {}

  private async save<T>(command: string, args: Record<string, unknown>): Promise<T> {
    const result = await invoke<{ value: T; sync: ExportStatus | null }>(command, {
      ...args,
      vaultSession: this.id,
    });
    if (result.sync) this.onExport(result.sync);
    return result.value;
  }

  async pickAndImportFiles(folder: string): Promise<FileImports | null> {
    if (!isTauriRuntime()) return null;
    const selected = await openDialog({
      multiple: true,
      filters: [
        {
          name: 'Visual & Design Assets',
          extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'mp4', 'mov', 'webm', 'fig', 'sketch', 'paper', 'pdf'],
        },
      ],
    });
    if (!selected) return null;
    const paths = Array.isArray(selected) ? selected : [selected];
    return this.importPaths(paths, folder);
  }

  async importPaths(paths: string[], folder: string): Promise<FileImports> {
    return this.save<FileImports>('import_files', { paths, folder });
  }

  async importFromUrl(url: string, folder: string, extraTags: string[] = []): Promise<IngestResult> {
    if (isTauriRuntime()) {
      return this.save<IngestResult>('import_from_url', { url, folder, tags: extraTags });
    }

    const res = await fetch(`/api/resolve-url?url=${encodeURIComponent(url)}`);
    let data: (ResolvedUrlResponse & { error?: string }) | null = null;
    try {
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        data = (await res.json()) as ResolvedUrlResponse & { error?: string };
      } else {
        const text = await res.text();
        if (text.trim().startsWith('{')) {
          data = JSON.parse(text) as ResolvedUrlResponse & { error?: string };
        }
      }
    } catch {
      data = null;
    }
    if (!res.ok || !data || data.error) {
      throw new Error(
        data?.error ||
          (!res.ok
            ? `URL resolver failed (HTTP ${res.status})`
            : 'Could not resolve media from URL')
      );
    }

    const proxiedMedia = `/api/media-proxy?url=${encodeURIComponent(data.mediaUrl)}&referer=${encodeURIComponent(data.sourceUrl)}`;
    const proxiedPoster = data.posterUrl
      ? `/api/media-proxy?url=${encodeURIComponent(data.posterUrl)}&referer=${encodeURIComponent(data.sourceUrl)}`
      : null;

    const paletteTarget = data.kind === 'video' ? proxiedPoster : proxiedMedia;
    const analysis = paletteTarget
      ? await analyzeImageUrlInBrowser(paletteTarget)
      : {
          width: data.width || 1280,
          height: data.height || 720,
          colors: ['#27272A', '#52525B', '#A1A1AA', '#D4D4D8', '#71717A', '#18181C'],
        };

    const w = analysis.width || data.width || (data.kind === 'video' ? 1280 : 1080);
    const h = analysis.height || data.height || (data.kind === 'video' ? 720 : 1080);
    const slug = data.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'capture';
    const filename = `${slug}.${data.ext.toLowerCase()}`;

    const tags = [...extraTags];

    const formattedDuration =
      data.kind === 'video'
        ? data.durationSec && Number.isFinite(data.durationSec) && data.durationSec > 0
          ? `${Math.floor(Math.round(data.durationSec) / 60)}:${String(Math.round(data.durationSec) % 60).padStart(2, '0')}`
          : 'VIDEO'
        : null;

    const asset: Asset = {
      id: `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title: data.title,
      filename,
      filePath: proxiedMedia,
      seedUrl: proxiedMedia,
      posterUrl: proxiedPoster,
      notes: data.notes,
      url: data.sourceUrl,
      dimensions: `${w}×${h}`,
      size: data.kind === 'video' ? 'Stream' : 'Web',
      sizeBytes: 0,
      assetType: data.ext,
      duration: formattedDuration,
      imported: formatNowStamp(),
      rating: 4,
      folder,
      collectionGroup: resolveFallbackGroup(folder),
      tags,
      colors: analysis.colors,
      tone: 'concrete',
      height: Math.max(150, Math.min(320, Math.round((200 * h) / Math.max(1, w)))),
      bookmarked: false,
      trashed: false,
      sha256: data.sourceUrl,
    };

    return {
      asset,
      duplicate: false,
      sourceSite: data.sourceSite,
    };
  }

  async importClipboardFile(file: File, folder: string): Promise<IngestResult> {
    const isVid = file.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(file.name);
    const ext =
      file.name.includes('.')
        ? file.name.split('.').pop()!.toUpperCase()
        : isVid
          ? 'MP4'
          : (file.type.split('/')[1] || 'PNG').toUpperCase().replace('JPEG', 'JPG');
    const safeFilename = file.name || `clipboard-capture.${ext.toLowerCase()}`;

    if (isTauriRuntime()) {
      const base64Data = await blobToBase64(file);
      return this.save<IngestResult>('import_clipboard_image', {
        base64Data,
        filename: safeFilename,
        folder,
      });
    }

    const srcUrl = isVid ? URL.createObjectURL(file) : await blobToBase64(file);
    const analysis = !isVid
      ? await analyzeImageUrlInBrowser(srcUrl)
      : {
          width: 1280,
          height: 720,
          colors: ['#27272A', '#52525B', '#A1A1AA', '#D4D4D8', '#71717A', '#18181C'],
        };
    const w = analysis.width || 1080;
    const h = analysis.height || 1080;
    const title =
      file.name && file.name !== 'image.png'
        ? file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ')
        : 'Clipboard capture';

    const asset: Asset = {
      id: `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title,
      filename: safeFilename,
      filePath: srcUrl,
      seedUrl: srcUrl,
      posterUrl: null,
      notes: '',
      url: '',
      dimensions: `${w}×${h}`,
      size: formatBytesBrowser(file.size),
      sizeBytes: file.size,
      assetType: ext,
      duration: isVid ? 'VIDEO' : null,
      imported: formatNowStamp(),
      rating: 4,
      folder,
      collectionGroup: resolveFallbackGroup(folder),
      tags: [],
      colors: analysis.colors,
      tone: 'concrete',
      height: Math.max(150, Math.min(320, Math.round((200 * h) / Math.max(1, w)))),
      bookmarked: false,
      trashed: false,
      sha256: `${safeFilename}_${file.size}`,
    };

    return {
      asset,
      duplicate: false,
      sourceSite: 'Clipboard',
    };
  }

  async updateAssets(payloads: AssetUpdatePayload[]): Promise<void> {
    if (isTauriRuntime()) {
      await this.save('update_assets', { payloads });
    }
  }

  async createCollection(name: string, parent?: string | null, icon?: string): Promise<Collection> {
    if (isTauriRuntime()) {
      return this.save<Collection>('create_collection', { name, parent: parent ?? null, icon: icon ?? 'cube' });
    }
    return { id: name, name, parent: parent ?? null, icon: icon ?? 'cube', sortOrder: 99 };
  }

  async renameCollection(id: string, newName: string): Promise<Collection | null> {
    if (isTauriRuntime()) {
      return this.save<Collection>('rename_collection', { id, newName });
    }
    return null;
  }

  async updateCollectionIcon(id: string, icon: string): Promise<Collection | null> {
    if (isTauriRuntime()) {
      return this.save<Collection>('update_collection_icon', { id, icon });
    }
    try {
      const raw = localStorage.getItem('linen-collection-icons');
      const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      map[id] = icon;
      localStorage.setItem('linen-collection-icons', JSON.stringify(map));
    } catch {
      // ignore storage errors
    }
    return null;
  }

  async deleteCollection(id: string): Promise<void> {
    if (isTauriRuntime()) {
      await this.save('delete_collection', { id });
    }
  }

  async reorderCollections(orderedIds: string[]): Promise<void> {
    if (isTauriRuntime()) {
      await this.save('reorder_collections', { orderedIds });
    }
  }

  async deleteAssets(assetIds: string[]): Promise<DeleteResult> {
    if (!isTauriRuntime()) return { deleted: assetIds.length, cleanupErrors: [] };
    return this.save<DeleteResult>('delete_assets_permanently', { assetIds });
  }

  async emptyTrash(): Promise<DeleteResult> {
    if (!isTauriRuntime()) return { deleted: 0, cleanupErrors: [] };
    return this.save<DeleteResult>('empty_trash', {});
  }

  async setTheme(theme: 'dark' | 'light'): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('set_theme', { theme, vaultSession: this.id });
    }
  }

  async syncNow(): Promise<SyncInfo | null> {
    if (isTauriRuntime()) {
      return invoke<SyncInfo>('sync_vault_now', { vaultSession: this.id });
    }
    return null;
  }

  async pickVaultFolder(): Promise<VaultState | null> {
    if (!isTauriRuntime()) return null;
    const selected = await openDialog({ directory: true, multiple: false, title: 'Choose Linen Vault Folder' });
    if (!selected || Array.isArray(selected)) return null;
    return invoke<VaultState>('switch_vault_folder', { path: selected, vaultSession: this.id });
  }
}
