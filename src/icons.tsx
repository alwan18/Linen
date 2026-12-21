import { useEffect, useSyncExternalStore } from 'react';
import {
  Aperture,
  Archive,
  Armchair,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  Box,
  Briefcase,
  Building,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CircleX,
  Clapperboard,
  Clipboard,
  Clock,
  CloudCheck,
  Command,
  Compass,
  Component,
  Contrast,
  Copy,
  Crown,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Flame,
  FlipHorizontal2,
  Flower2,
  Folder,
  FolderOpen,
  Funnel,
  Gem,
  Glasses,
  Globe,
  Heart,
  Home,
  Image,
  ImageOff,
  Inbox,
  Info,
  Lamp,
  Landmark,
  Layers,
  LayoutGrid,
  Leaf,
  Lightbulb,
  Link,
  Maximize2,
  Monitor,
  Moon,
  MousePointer2,
  Music,
  Package,
  Palette,
  PanelLeft,
  PanelRightClose,
  PenTool,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Ruler,
  Search,
  Settings,
  Shapes,
  Shirt,
  SlidersHorizontal,
  Smartphone,
  Star,
  Sun,
  SwatchBook,
  Tablet,
  Tag,
  Trash,
  Type,
  Upload,
  Video,
  WandSparkles,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from 'lucide-react';

function pascalToKebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-zA-Z])(\d)/g, '$1-$2')
    .toLowerCase();
}

function pascalToLabel(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .trim();
}

// Explicit named icon subset for Kestrel chrome, default collections, and featured picker icons
const EAGER_ICONS: Record<string, LucideIcon> = {
  Aperture,
  Archive,
  Armchair,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  Box,
  Briefcase,
  Building,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CircleX,
  Clapperboard,
  Clipboard,
  Clock,
  CloudCheck,
  Command,
  Compass,
  Component,
  Contrast,
  Copy,
  Crown,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  FileText,
  Film,
  Flame,
  FlipHorizontal2,
  Flower2,
  Folder,
  FolderOpen,
  Funnel,
  Gem,
  Glasses,
  Globe,
  Heart,
  Home,
  Image,
  ImageOff,
  Inbox,
  Info,
  Lamp,
  Landmark,
  Layers,
  LayoutGrid,
  Leaf,
  Lightbulb,
  Link,
  Maximize2,
  Monitor,
  Moon,
  MousePointer2,
  Music,
  Package,
  Palette,
  PanelLeft,
  PanelRightClose,
  PenTool,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Ruler,
  Search,
  Settings,
  Shapes,
  Shirt,
  SlidersHorizontal,
  Smartphone,
  Star,
  Sun,
  SwatchBook,
  Tablet,
  Tag,
  Trash,
  Type,
  Upload,
  Video,
  WandSparkles,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
};

// Lookup maps seeded with eager icons; merged with the full Lucide catalog when lazy chunk loads
const LUCIDE_BY_KEBAB: Record<string, LucideIcon> = {};
const LUCIDE_BY_PASCAL: Record<string, LucideIcon> = {};
for (const [pascalName, iconComp] of Object.entries(EAGER_ICONS)) {
  LUCIDE_BY_PASCAL[pascalName] = iconComp;
  LUCIDE_BY_KEBAB[pascalToKebab(pascalName)] = iconComp;
}

// Backwards-compatible aliases used across Kestrel UI & existing saved collections
const LEGACY_ALIASES: Record<string, { icon: LucideIcon; filled?: boolean; canonicalId?: string }> = {
  plus: { icon: Plus, canonicalId: 'plus' },
  'sidebar-simple': { icon: PanelLeft, canonicalId: 'panel-left' },
  'panel-right-close': { icon: PanelRightClose, canonicalId: 'panel-right-close' },
  'caret-up-down': { icon: ChevronsUpDown, canonicalId: 'chevrons-up-down' },
  tray: { icon: Inbox, canonicalId: 'inbox' },
  'folder-dashed': { icon: FolderOpen, canonicalId: 'folder-open' },
  heart: { icon: Heart, canonicalId: 'heart' },
  'heart-fill': { icon: Heart, filled: true, canonicalId: 'heart' },
  tag: { icon: Tag, canonicalId: 'tag' },
  trash: { icon: Trash, canonicalId: 'trash' },
  'clock-clockwise': { icon: Clock, canonicalId: 'clock' },
  star: { icon: Star, canonicalId: 'star' },
  'star-fill': { icon: Star, filled: true, canonicalId: 'star' },
  'caret-down-fill': { icon: ChevronDown, canonicalId: 'chevron-down' },
  'caret-right-fill': { icon: ChevronRight, canonicalId: 'chevron-right' },
  'bezier-curve': { icon: PenTool, canonicalId: 'pen-tool' },
  lightbulb: { icon: Lightbulb, canonicalId: 'lightbulb' },
  camera: { icon: Camera, canonicalId: 'camera' },
  't-shirt': { icon: Shirt, canonicalId: 'shirt' },
  cube: { icon: Box, canonicalId: 'box' },
  buildings: { icon: Building, canonicalId: 'building' },
  palette: { icon: Palette, canonicalId: 'palette' },
  desktop: { icon: Monitor, canonicalId: 'monitor' },
  funnel: { icon: Funnel, canonicalId: 'funnel' },
  'cloud-check': { icon: CloudCheck, canonicalId: 'cloud-check' },
  'caret-left': { icon: ChevronLeft, canonicalId: 'chevron-left' },
  'caret-right': { icon: ChevronRight, canonicalId: 'chevron-right' },
  'squares-four': { icon: LayoutGrid, canonicalId: 'layout-grid' },
  'sliders-horizontal': { icon: SlidersHorizontal, canonicalId: 'sliders-horizontal' },
  'magnifying-glass': { icon: Search, canonicalId: 'search' },
  'magnifying-glass-minus': { icon: ZoomOut, canonicalId: 'zoom-out' },
  'magnifying-glass-plus': { icon: ZoomIn, canonicalId: 'zoom-in' },
  'x-circle-fill': { icon: CircleX, canonicalId: 'circle-x' },
  'push-pin': { icon: Pin, canonicalId: 'pin' },
  'arrow-square-out': { icon: ExternalLink, canonicalId: 'external-link' },
  'arrow-up-right': { icon: ArrowUpRight, canonicalId: 'arrow-up-right' },
  x: { icon: X, canonicalId: 'x' },
  copy: { icon: Copy, canonicalId: 'copy' },
  eye: { icon: Eye, canonicalId: 'eye' },
  check: { icon: Check, canonicalId: 'check' },
  'play-fill': { icon: Play, filled: true, canonicalId: 'play' },
  sun: { icon: Sun, canonicalId: 'sun' },
  moon: { icon: Moon, canonicalId: 'moon' },
  export: { icon: Upload, canonicalId: 'upload' },
  'flip-horizontal': { icon: FlipHorizontal2, canonicalId: 'flip-horizontal' },
  'corners-out': { icon: Maximize2, canonicalId: 'maximize-2' },
  command: { icon: Command, canonicalId: 'command' },
  folder: { icon: Folder, canonicalId: 'folder' },
  'pencil-simple': { icon: Pencil, canonicalId: 'pencil' },
  'arrow-counter-clockwise': { icon: RotateCcw, canonicalId: 'rotate-ccw' },
  'image-broken': { icon: ImageOff, canonicalId: 'image-off' },
  info: { icon: Info, canonicalId: 'info' },
  'dots-three': { icon: Ellipsis, canonicalId: 'ellipsis' },
  swatches: { icon: SwatchBook, canonicalId: 'swatch-book' },
  'link-simple': { icon: Link, canonicalId: 'link' },
  'film-strip': { icon: Film, canonicalId: 'film' },
  clipboard: { icon: Clipboard, canonicalId: 'clipboard' },
  'arrows-clockwise': { icon: RefreshCw, canonicalId: 'refresh-cw' },
  'download-simple': { icon: Download, canonicalId: 'download' },
  'caret-down': { icon: ChevronDown, canonicalId: 'chevron-down' },
  settings: { icon: Settings, canonicalId: 'settings' },
  'circle-half': { icon: Contrast, canonicalId: 'contrast' },
  flower: { icon: Flower2, canonicalId: 'flower-2' },
  wand: { icon: WandSparkles, canonicalId: 'wand-sparkles' },
};

export interface CollectionIconOption {
  id: string;
  label: string;
  searchText: string;
}

// Curated creative & design icons pinned first so the picker opens instantaneously
// with top visual-vault choices while the full Lucide library loads dynamically.
const FEATURED_COLLECTION_ICONS: Array<{ id: string; label: string; keywords: string }> = [
  { id: 'folder', label: 'Folder', keywords: 'file collection group' },
  { id: 'folder-open', label: 'Folder Open', keywords: 'directory archive' },
  { id: 'layers', label: 'Layers', keywords: 'stack design ui figma' },
  { id: 'layout-grid', label: 'Layout Grid', keywords: 'layout gallery board' },
  { id: 'bookmark', label: 'Bookmark', keywords: 'save favorite' },
  { id: 'star', label: 'Star', keywords: 'favorite top pick' },
  { id: 'heart', label: 'Heart', keywords: 'love like' },

  { id: 'pen-tool', label: 'Pen Tool', keywords: 'vector design curve illustration bezier' },
  { id: 'palette', label: 'Palette', keywords: 'color art paint illustration' },
  { id: 'swatch-book', label: 'Swatch Book', keywords: 'color brand palette swatches' },
  { id: 'shapes', label: 'Shapes', keywords: 'geometry brand icon graphic' },
  { id: 'type', label: 'Type', keywords: 'typography font text lettering editorial' },
  { id: 'component', label: 'Component', keywords: 'system ui tokens' },
  { id: 'ruler', label: 'Ruler', keywords: 'measure grid layout' },

  { id: 'monitor', label: 'Monitor', keywords: 'ui web screen app desktop' },
  { id: 'smartphone', label: 'Smartphone', keywords: 'phone mobile ios app ui' },
  { id: 'tablet', label: 'Tablet', keywords: 'ipad screen sketch' },
  { id: 'box', label: 'Box', keywords: '3d render blender product cube' },
  { id: 'wand-sparkles', label: 'Wand Sparkles', keywords: 'magic ai motion effects shader' },
  { id: 'lightbulb', label: 'Lightbulb', keywords: 'inspiration idea concept moodboard' },
  { id: 'zap', label: 'Zap', keywords: 'energy motion fast kinetic' },

  { id: 'camera', label: 'Camera', keywords: 'photography portrait photo' },
  { id: 'aperture', label: 'Aperture', keywords: 'lens photography editorial' },
  { id: 'image', label: 'Image', keywords: 'picture art print poster' },
  { id: 'film', label: 'Film', keywords: 'cinema video analog' },
  { id: 'video', label: 'Video', keywords: 'clip motion reel' },
  { id: 'clapperboard', label: 'Clapperboard', keywords: 'cinema movie director motion' },
  { id: 'music', label: 'Music', keywords: 'album cover audio sound' },

  { id: 'building', label: 'Building', keywords: 'architecture concrete urban buildings' },
  { id: 'landmark', label: 'Landmark', keywords: 'museum classic sculpture' },
  { id: 'home', label: 'Home', keywords: 'interior house space' },
  { id: 'armchair', label: 'Armchair', keywords: 'furniture interior chair room' },
  { id: 'lamp', label: 'Lamp', keywords: 'lighting industrial interior object' },
  { id: 'shirt', label: 'Shirt', keywords: 'fashion apparel lookbook clothing t-shirt' },
  { id: 'glasses', label: 'Glasses', keywords: 'eyewear fashion accessories editorial' },

  { id: 'gem', label: 'Gem', keywords: 'luxury jewelry craft' },
  { id: 'crown', label: 'Crown', keywords: 'brand luxury premium' },
  { id: 'flower-2', label: 'Flower', keywords: 'botanical nature floral organic' },
  { id: 'leaf', label: 'Leaf', keywords: 'nature organic earth botanical' },
  { id: 'sun', label: 'Sun', keywords: 'light daylight summer' },
  { id: 'moon', label: 'Moon', keywords: 'night dark twilight' },
  { id: 'flame', label: 'Flame', keywords: 'hot trending bold fire' },

  { id: 'book-open', label: 'Book Open', keywords: 'editorial book magazine print publication' },
  { id: 'file-text', label: 'File Text', keywords: 'document notes spec brief' },
  { id: 'briefcase', label: 'Briefcase', keywords: 'client project portfolio work' },
  { id: 'package', label: 'Package', keywords: 'packaging product box branding' },
  { id: 'globe', label: 'Globe', keywords: 'web website internet digital' },
  { id: 'compass', label: 'Compass', keywords: 'explore direction travel discovery' },
  { id: 'archive', label: 'Archive', keywords: 'vault storage reference' },
];

const FEATURED_OPTIONS: CollectionIconOption[] = (() => {
  const seen = new Set<string>();
  const list: CollectionIconOption[] = [];
  for (const item of FEATURED_COLLECTION_ICONS) {
    if (!LUCIDE_BY_KEBAB[item.id] || seen.has(item.id)) continue;
    seen.add(item.id);
    list.push({
      id: item.id,
      label: item.label,
      searchText: `${item.label} ${item.id} ${item.keywords}`.toLowerCase(),
    });
  }
  return list;
})();

let allIconsCache: CollectionIconOption[] = FEATURED_OPTIONS;
let allIconsLoaded = false;
let allIconsPromise: Promise<CollectionIconOption[]> | null = null;
let catalogVersion = 0;
const listeners = new Set<() => void>();

function subscribeCatalog(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getCatalogVersion(): number {
  return catalogVersion;
}

function notifyCatalogLoaded(): void {
  catalogVersion += 1;
  for (const cb of listeners) cb();
}

export function isAllLucideIconsLoaded(): boolean {
  return allIconsLoaded;
}

export function getCollectionIcons(): CollectionIconOption[] {
  return allIconsCache;
}

export function loadAllLucideIcons(): Promise<CollectionIconOption[]> {
  if (allIconsLoaded) return Promise.resolve(allIconsCache);
  if (allIconsPromise) return allIconsPromise;

  allIconsPromise = import('lucide-react')
    .then((mod) => {
      const fullIcons = mod.icons;
      const seen = new Set<string>(FEATURED_OPTIONS.map((item) => item.id));
      const remaining: CollectionIconOption[] = [];

      for (const [pascalName, iconComp] of Object.entries(fullIcons)) {
        const kebab = pascalToKebab(pascalName);
        LUCIDE_BY_PASCAL[pascalName] = iconComp;
        LUCIDE_BY_KEBAB[kebab] = iconComp;
        if (seen.has(kebab)) continue;
        seen.add(kebab);
        const label = pascalToLabel(pascalName);
        remaining.push({
          id: kebab,
          label,
          searchText: `${label} ${kebab} ${pascalName}`.toLowerCase(),
        });
      }

      remaining.sort((a, b) => a.label.localeCompare(b.label));
      allIconsCache = [...FEATURED_OPTIONS, ...remaining];
      allIconsLoaded = true;
      notifyCatalogLoaded();
      return allIconsCache;
    })
    .catch((err) => {
      allIconsPromise = null;
      throw err;
    });

  return allIconsPromise;
}

export const COLLECTION_ICONS: CollectionIconOption[] = FEATURED_OPTIONS;

export function resolveCanonicalIconId(name: string): string {
  const legacy = LEGACY_ALIASES[name];
  if (legacy?.canonicalId) return legacy.canonicalId;
  if (LUCIDE_BY_KEBAB[name]) return name;
  const kebab = pascalToKebab(name);
  if (LUCIDE_BY_KEBAB[kebab]) return kebab;
  return name;
}

export function PhIcon({
  name,
  size = 14,
  className = '',
}: {
  name: string;
  size?: number;
  className?: string;
}) {
  const legacy = LEGACY_ALIASES[name];
  const resolved = legacy?.icon ?? LUCIDE_BY_KEBAB[name] ?? LUCIDE_BY_PASCAL[name];

  useSyncExternalStore(subscribeCatalog, getCatalogVersion, getCatalogVersion);

  useEffect(() => {
    if (!resolved && !allIconsLoaded) {
      loadAllLucideIcons().catch(() => {});
    }
  }, [resolved]);

  const Icon = resolved ?? LUCIDE_BY_KEBAB[name] ?? LUCIDE_BY_PASCAL[name] ?? Folder;
  return (
    <Icon
      className={`ph-icon ${className}`}
      size={size}
      strokeWidth={1.85}
      fill={legacy?.filled ? 'currentColor' : 'none'}
      aria-hidden="true"
    />
  );
}
