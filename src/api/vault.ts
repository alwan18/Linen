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

const FALLBACK_COLLECTIONS: Collection[] = [
  { id: 'Design Files', name: 'Design Files', parent: null, icon: 'bezier-curve', sortOrder: 1 },
  { id: 'Figma & Paper', name: 'Figma & Paper', parent: 'Design Files', icon: 'desktop', sortOrder: 2 },
  { id: 'Vector SVGs', name: 'Vector SVGs', parent: 'Design Files', icon: 'tag', sortOrder: 3 },
  { id: 'Motion Clips', name: 'Motion Clips', parent: 'Design Files', icon: 'play-fill', sortOrder: 4 },
  { id: 'Inspiration', name: 'Inspiration', parent: null, icon: 'lightbulb', sortOrder: 5 },
  { id: 'Photography', name: 'Photography', parent: 'Inspiration', icon: 'camera', sortOrder: 6 },
  { id: 'Fashion', name: 'Fashion', parent: 'Inspiration', icon: 't-shirt', sortOrder: 7 },
  { id: '3D Renders', name: '3D Renders', parent: 'Inspiration', icon: 'cube', sortOrder: 8 },
  { id: 'Architecture', name: 'Architecture', parent: 'Inspiration', icon: 'buildings', sortOrder: 9 },
  { id: 'Illustration', name: 'Illustration', parent: null, icon: 'palette', sortOrder: 10 },
  { id: 'UI Design', name: 'UI Design', parent: null, icon: 'desktop', sortOrder: 11 },
];

const FALLBACK_ASSETS: Asset[] = [
  {
    id: 'ed_01',
    title: 'Curved white atrium',
    filename: 'curved-white-atrium.jpg',
    filePath: '/seed-assets/editorial_01.jpg',
    seedUrl: '/seed-assets/editorial_01.jpg',
    notes: 'Sculptural white curved ribbons opening into a crisp cerulean sky.',
    url: 'unsplash.com/photos/1518005020951',
    dimensions: '1080×1378',
    size: '236 KB',
    sizeBytes: 241669,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/14 11:42',
    rating: 5,
    folder: 'Architecture',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Architecture', 'Minimal'],
    colors: ['#6DB8DF', '#5682AF', '#98CEE7', '#385783', '#253E69', '#0F080F'],
    tone: 'blue',
    height: 276,
    bookmarked: true,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_02',
    title: 'Cantilevered white museum',
    filename: 'cantilevered-museum.jpg',
    filePath: '/seed-assets/editorial_02.jpg',
    seedUrl: '/seed-assets/editorial_02.jpg',
    notes: 'Sharp white tiled volume cantilevered above a glazed triangular facade.',
    url: 'unsplash.com/photos/1487958449943',
    dimensions: '1080×720',
    size: '118 KB',
    sizeBytes: 120778,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/14 10:18',
    rating: 5,
    folder: 'Architecture',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Architecture', 'Modernist'],
    colors: ['#F6F7F9', '#DEE5EB', '#AEBBC6', '#C8D3DE', '#87959F', '#59646A'],
    tone: 'concrete',
    height: 166,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_03',
    title: 'Arc lamp dining alcove',
    filename: 'arc-lamp-alcove.jpg',
    filePath: '/seed-assets/editorial_03.jpg',
    seedUrl: '/seed-assets/editorial_03.jpg',
    notes: 'Sunlit white timber nook with chrome arc lamp, oak table, and sheer linen drapes.',
    url: 'unsplash.com/photos/1519710164239',
    dimensions: '1080×1620',
    size: '209 KB',
    sizeBytes: 213638,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/13 19:05',
    rating: 5,
    folder: 'Photography',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Interior', 'Minimal'],
    colors: ['#CBCBC9', '#B8B8B2', '#E0E0DF', '#A09E96', '#88887E', '#F4F4F4'],
    tone: 'concrete',
    height: 296,
    bookmarked: true,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_04',
    title: 'Cobalt studio portrait',
    filename: 'cobalt-studio-portrait.jpg',
    filePath: '/seed-assets/editorial_04.jpg',
    seedUrl: '/seed-assets/editorial_04.jpg',
    notes: 'Minimalist editorial portrait lit with cool cobalt bounce and warm rim light.',
    url: 'unsplash.com/photos/1534528741775',
    dimensions: '1080×1350',
    size: '131 KB',
    sizeBytes: 134560,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/13 16:30',
    rating: 5,
    folder: 'Fashion',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Portrait', 'Studio'],
    colors: ['#0E1D3E', '#9DA0E3', '#938AB3', '#242126', '#5370C6', '#C69780'],
    tone: 'blue',
    height: 268,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_05',
    title: 'Matte black wall lamp',
    filename: 'matte-wall-lamp.jpg',
    filePath: '/seed-assets/editorial_05.jpg',
    seedUrl: '/seed-assets/editorial_05.jpg',
    notes: 'Quiet industrial sconce study framed against pale mineral plaster.',
    url: 'unsplash.com/photos/1494438639946',
    dimensions: '1080×723',
    size: '101 KB',
    sizeBytes: 103380,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/13 14:12',
    rating: 4,
    folder: 'Design Files',
    collectionGroup: 'Design Files',
    tags: ['Editorial', 'Object', 'Minimal'],
    colors: ['#ABB9AD', '#E8E8E6', '#94A499', '#CBD1CC', '#7D8B80', '#687269'],
    tone: 'concrete',
    height: 164,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_06',
    title: 'Charcoal knit portrait',
    filename: 'charcoal-knit-portrait.jpg',
    filePath: '/seed-assets/editorial_06.jpg',
    seedUrl: '/seed-assets/editorial_06.jpg',
    notes: 'Stark low-key studio portrait in heavy charcoal wool against obsidian black.',
    url: 'unsplash.com/photos/1506794778202',
    dimensions: '1080×1620',
    size: '377 KB',
    sizeBytes: 386398,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/12 21:04',
    rating: 5,
    folder: 'Photography',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Monochrome', 'Portrait'],
    colors: ['#060505', '#262622', '#373833', '#7F533F', '#543523', '#9C6A55'],
    tone: 'concrete',
    height: 296,
    bookmarked: true,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_07',
    title: 'Cathedral coat editorial',
    filename: 'cathedral-coat.jpg',
    filePath: '/seed-assets/editorial_07.jpg',
    seedUrl: '/seed-assets/editorial_07.jpg',
    notes: 'Tailored pale wool overcoat photographed before gothic limestone spires.',
    url: 'unsplash.com/photos/1539109136881',
    dimensions: '1080×1620',
    size: '327 KB',
    sizeBytes: 334493,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/12 18:19',
    rating: 4,
    folder: 'Fashion',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Fashion', 'Outerwear'],
    colors: ['#B8CEE1', '#504235', '#888281', '#9B9A9C', '#D2E3F2', '#7D716A'],
    tone: 'blue',
    height: 286,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_08',
    title: 'Bauhaus print salon',
    filename: 'bauhaus-print-salon.jpg',
    filePath: '/seed-assets/editorial_08.jpg',
    seedUrl: '/seed-assets/editorial_08.jpg',
    notes: 'Minimalist salon pairing a geometric print, brass floor lamp, and sculptural chair.',
    url: 'unsplash.com/photos/1586023492125',
    dimensions: '1080×953',
    size: '132 KB',
    sizeBytes: 135021,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/12 15:40',
    rating: 5,
    folder: 'Architecture',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Interior', 'Furniture'],
    colors: ['#242421', '#DFE1E3', '#B8B4B0', '#CECCCC', '#695240', '#0C0E0D'],
    tone: 'concrete',
    height: 214,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_09',
    title: 'Teal sky lookbook',
    filename: 'teal-sky-lookbook.jpg',
    filePath: '/seed-assets/editorial_09.jpg',
    seedUrl: '/seed-assets/editorial_09.jpg',
    notes: 'High-contrast outdoor fashion editorial framed against deep cyan sky.',
    url: 'unsplash.com/photos/1529139574466',
    dimensions: '1080×1620',
    size: '208 KB',
    sizeBytes: 212774,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/11 19:22',
    rating: 4,
    folder: 'Fashion',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Fashion', 'Lookbook'],
    colors: ['#0D0B0C', '#015667', '#251C1E', '#016E7D', '#E20112', '#52221E'],
    tone: 'concrete',
    height: 286,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_10',
    title: 'Twilight glass pavilion',
    filename: 'twilight-pavilion.jpg',
    filePath: '/seed-assets/editorial_10.jpg',
    seedUrl: '/seed-assets/editorial_10.jpg',
    notes: 'Modernist timber-and-glass residence glowing warmly at blue hour.',
    url: 'unsplash.com/photos/1600585154340',
    dimensions: '1080×720',
    size: '210 KB',
    sizeBytes: 215529,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/11 14:11',
    rating: 5,
    folder: 'Architecture',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Architecture', 'Twilight'],
    colors: ['#20261F', '#373A3E', '#0D0E0F', '#4F586B', '#656F83', '#9FACCD'],
    tone: 'concrete',
    height: 166,
    bookmarked: true,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_11',
    title: 'Hand-thrown stoneware',
    filename: 'hand-thrown-stoneware.jpg',
    filePath: '/seed-assets/editorial_11.jpg',
    seedUrl: '/seed-assets/editorial_11.jpg',
    notes: 'Matte glazed ceramic plates stacked on weathered studio oak.',
    url: 'unsplash.com/photos/1578749556568',
    dimensions: '1080×720',
    size: '151 KB',
    sizeBytes: 154500,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/10 17:55',
    rating: 4,
    folder: 'Photography',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Still Life', 'Ceramic'],
    colors: ['#201F20', '#9D7E6C', '#866858', '#3E3A38', '#FBF7F6', '#B3CAE3'],
    tone: 'concrete',
    height: 166,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_12',
    title: 'Monochrome steel towers',
    filename: 'monochrome-towers.jpg',
    filePath: '/seed-assets/editorial_12.jpg',
    seedUrl: '/seed-assets/editorial_12.jpg',
    notes: 'Dramatic upward perspective of dark glass skyscrapers meeting overcast daylight.',
    url: 'unsplash.com/photos/1486406146926',
    dimensions: '1080×720',
    size: '190 KB',
    sizeBytes: 194849,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/10 13:04',
    rating: 5,
    folder: 'Architecture',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Architecture', 'Monochrome'],
    colors: ['#E1E9F5', '#0C0F11', '#1F2125', '#39424E', '#6B809B', '#C7D2E1'],
    tone: 'concrete',
    height: 170,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_13',
    title: 'Suspended linen archive',
    filename: 'suspended-linen.jpg',
    filePath: '/seed-assets/editorial_13.jpg',
    seedUrl: '/seed-assets/editorial_13.jpg',
    notes: 'Minimalist hanging garment rail in neutral cotton, sand, and charcoal tones.',
    url: 'unsplash.com/photos/1490481651871',
    dimensions: '1080×720',
    size: '95 KB',
    sizeBytes: 96787,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/09 16:30',
    rating: 4,
    folder: 'Fashion',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Fashion', 'Textiles'],
    colors: ['#E7E2DD', '#D2CBC5', '#F9F7F3', '#261D21', '#878185', '#B6AEAD'],
    tone: 'concrete',
    height: 162,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_14',
    title: 'Quiet studio corner',
    filename: 'quiet-studio-corner.jpg',
    filePath: '/seed-assets/editorial_14.jpg',
    seedUrl: '/seed-assets/editorial_14.jpg',
    notes: 'Minimalist living room study with soft gray wall, matte black lamp, and greenery.',
    url: 'unsplash.com/photos/1513694203232',
    dimensions: '1080×721',
    size: '93 KB',
    sizeBytes: 94830,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/09 11:20',
    rating: 4,
    folder: 'Architecture',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Interior', 'Minimal'],
    colors: ['#C9CDCD', '#B1B5B4', '#DBDFE4', '#9D9D9A', '#050C12', '#828481'],
    tone: 'concrete',
    height: 168,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_15',
    title: 'Warm concrete lounge',
    filename: 'warm-concrete-lounge.jpg',
    filePath: '/seed-assets/editorial_15.jpg',
    seedUrl: '/seed-assets/editorial_15.jpg',
    notes: 'Architectural concrete and warm oak lounge illuminated by clerestory glazing.',
    url: 'unsplash.com/photos/1618221195710',
    dimensions: '1080×570',
    size: '148 KB',
    sizeBytes: 151562,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/08 18:45',
    rating: 5,
    folder: 'Architecture',
    collectionGroup: 'Inspiration',
    tags: ['Editorial', 'Architecture', 'Interior'],
    colors: ['#806A50', '#695540', '#524334', '#B9AD9D', '#CEC6B7', '#28281F'],
    tone: 'warm',
    height: 152,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
  {
    id: 'ed_16',
    title: 'Morning reading flatlay',
    filename: 'morning-reading.jpg',
    filePath: '/seed-assets/editorial_16.jpg',
    seedUrl: '/seed-assets/editorial_16.jpg',
    notes: 'Overhead editorial still life with open paperback, tortoise frames, and espresso.',
    url: 'unsplash.com/photos/1544716278',
    dimensions: '1080×810',
    size: '88 KB',
    sizeBytes: 90056,
    assetType: 'JPG',
    duration: null,
    imported: '2026/12/08 09:15',
    rating: 4,
    folder: 'Design Files',
    collectionGroup: 'Design Files',
    tags: ['Editorial', 'Still Life', 'Print'],
    colors: ['#D2CDD2', '#B9AFB0', '#9C8882', '#836D69', '#B2856A', '#9C6D52'],
    tone: 'concrete',
    height: 184,
    bookmarked: false,
    trashed: false,
    sha256: '',
  },
];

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
      const raw = localStorage.getItem('kestrel-collection-icons');
      if (raw) savedIcons = JSON.parse(raw) as Record<string, string>;
    } catch {
      // ignore storage errors
    }
    let savedTheme: 'dark' | 'light' = 'dark';
    try {
      const rawMode = localStorage.getItem('kestrel-theme-mode');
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
        lastSyncedLabel: '2s ago',
        totalAssets: FALLBACK_ASSETS.length,
      },
      theme: savedTheme,
    };
  },

  async pickAndImportFiles(folder: string): Promise<Asset[]> {
    if (!isTauriRuntime()) return [];
    const selected = await openDialog({
      multiple: true,
      filters: [
        {
          name: 'Visual & Design Assets',
          extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'mp4', 'mov', 'webm', 'fig', 'sketch', 'paper', 'pdf'],
        },
      ],
    });
    if (!selected) return [];
    const paths = Array.isArray(selected) ? selected : [selected];
    return invoke<Asset[]>('import_files', { paths, folder });
  },

  async importPaths(paths: string[], folder: string): Promise<Asset[]> {
    if (!isTauriRuntime()) return [];
    return invoke<Asset[]>('import_files', { paths, folder });
  },

  async importFromUrl(url: string, folder: string, extraTags: string[] = []): Promise<IngestResult> {
    if (isTauriRuntime()) {
      return invoke<IngestResult>('import_from_url', { url, folder, tags: extraTags });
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
  },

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
      return invoke<IngestResult>('import_clipboard_image', {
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
  },

  async updateAsset(payload: AssetUpdatePayload): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('update_asset', { payload });
    }
  },

  async createCollection(name: string, parent?: string | null, icon?: string): Promise<Collection> {
    if (isTauriRuntime()) {
      return invoke<Collection>('create_collection', { name, parent: parent ?? null, icon: icon ?? 'cube' });
    }
    return { id: name, name, parent: parent ?? null, icon: icon ?? 'cube', sortOrder: 99 };
  },

  async renameCollection(id: string, newName: string): Promise<Collection | null> {
    if (isTauriRuntime()) {
      return invoke<Collection>('rename_collection', { id, newName });
    }
    return null;
  },

  async updateCollectionIcon(id: string, icon: string): Promise<Collection | null> {
    if (isTauriRuntime()) {
      return invoke<Collection>('update_collection_icon', { id, icon });
    }
    try {
      const raw = localStorage.getItem('kestrel-collection-icons');
      const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
      map[id] = icon;
      localStorage.setItem('kestrel-collection-icons', JSON.stringify(map));
    } catch {
      // ignore storage errors
    }
    return null;
  },

  async deleteCollection(id: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('delete_collection', { id });
    }
  },

  async reorderCollections(orderedIds: string[]): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('reorder_collections', { orderedIds });
    }
  },

  async deleteAssetPermanently(assetId: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('delete_asset_permanently', { assetId });
    }
  },

  async emptyTrash(): Promise<number> {
    if (isTauriRuntime()) {
      return invoke<number>('empty_trash');
    }
    return 0;
  },

  async setTheme(theme: 'dark' | 'light'): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('set_theme', { theme });
    }
  },

  async syncNow(): Promise<SyncInfo | null> {
    if (isTauriRuntime()) {
      return invoke<SyncInfo>('sync_vault_now');
    }
    return null;
  },

  async pickVaultFolder(): Promise<VaultState | null> {
    if (!isTauriRuntime()) return null;
    const selected = await openDialog({ directory: true, multiple: false, title: 'Choose Linen Vault Folder' });
    if (!selected || Array.isArray(selected)) return null;
    return invoke<VaultState>('switch_vault_folder', { path: selected });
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

  async revealInFinder(assetId: string): Promise<void> {
    if (isTauriRuntime()) {
      await invoke('reveal_asset_in_finder', { assetId });
    }
  },

  async revealAssetsInFinder(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    if (isTauriRuntime()) {
      await invoke('reveal_assets_in_finder', { paths });
    }
  },

  async getMcpConfig(vaultPathFallback = '~/Linen Vault'): Promise<McpConfigInfo> {
    if (isTauriRuntime()) {
      return invoke<McpConfigInfo>('get_mcp_config');
    }
    const binaryPath =
      '/Users/alwanrosyadi/.gemini/antigravity/scratch/kestrel-app/src-tauri/target/release/kestrel-mcp';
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
    };
  },
};
