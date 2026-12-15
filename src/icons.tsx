import React from 'react';
import { FlipHorizontal2, icons as LUCIDE_ALL_ICONS, type LucideIcon } from 'lucide-react';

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

// Lookup map for every Lucide icon by kebab-case name (e.g. "alarm-clock", "origami")
const LUCIDE_BY_KEBAB: Record<string, LucideIcon> = {};
for (const [pascalName, iconComp] of Object.entries(LUCIDE_ALL_ICONS)) {
  const kebab = pascalToKebab(pascalName);
  LUCIDE_BY_KEBAB[kebab] = iconComp;
}

// Backwards-compatible aliases used across Kestrel UI & existing saved collections
const LEGACY_ALIASES: Record<string, { icon: LucideIcon; filled?: boolean; canonicalId?: string }> = {
  plus: { icon: LUCIDE_ALL_ICONS.Plus, canonicalId: 'plus' },
  'sidebar-simple': { icon: LUCIDE_ALL_ICONS.PanelLeft, canonicalId: 'panel-left' },
  'panel-right-close': { icon: LUCIDE_ALL_ICONS.PanelRightClose, canonicalId: 'panel-right-close' },
  'caret-up-down': { icon: LUCIDE_ALL_ICONS.ChevronsUpDown, canonicalId: 'chevrons-up-down' },
  tray: { icon: LUCIDE_ALL_ICONS.Inbox, canonicalId: 'inbox' },
  'folder-dashed': { icon: LUCIDE_ALL_ICONS.FolderOpen, canonicalId: 'folder-open' },
  heart: { icon: LUCIDE_ALL_ICONS.Heart, canonicalId: 'heart' },
  'heart-fill': { icon: LUCIDE_ALL_ICONS.Heart, filled: true, canonicalId: 'heart' },
  tag: { icon: LUCIDE_ALL_ICONS.Tag, canonicalId: 'tag' },
  trash: { icon: LUCIDE_ALL_ICONS.Trash, canonicalId: 'trash' },
  'clock-clockwise': { icon: LUCIDE_ALL_ICONS.Clock, canonicalId: 'clock' },
  star: { icon: LUCIDE_ALL_ICONS.Star, canonicalId: 'star' },
  'star-fill': { icon: LUCIDE_ALL_ICONS.Star, filled: true, canonicalId: 'star' },
  'caret-down-fill': { icon: LUCIDE_ALL_ICONS.ChevronDown, canonicalId: 'chevron-down' },
  'caret-right-fill': { icon: LUCIDE_ALL_ICONS.ChevronRight, canonicalId: 'chevron-right' },
  'bezier-curve': { icon: LUCIDE_ALL_ICONS.PenTool, canonicalId: 'pen-tool' },
  lightbulb: { icon: LUCIDE_ALL_ICONS.Lightbulb, canonicalId: 'lightbulb' },
  camera: { icon: LUCIDE_ALL_ICONS.Camera, canonicalId: 'camera' },
  't-shirt': { icon: LUCIDE_ALL_ICONS.Shirt, canonicalId: 'shirt' },
  cube: { icon: LUCIDE_ALL_ICONS.Box, canonicalId: 'box' },
  buildings: { icon: LUCIDE_ALL_ICONS.Building, canonicalId: 'building' },
  palette: { icon: LUCIDE_ALL_ICONS.Palette, canonicalId: 'palette' },
  desktop: { icon: LUCIDE_ALL_ICONS.Monitor, canonicalId: 'monitor' },
  funnel: { icon: LUCIDE_ALL_ICONS.Funnel, canonicalId: 'funnel' },
  'cloud-check': { icon: LUCIDE_ALL_ICONS.CloudCheck, canonicalId: 'cloud-check' },
  'caret-left': { icon: LUCIDE_ALL_ICONS.ChevronLeft, canonicalId: 'chevron-left' },
  'caret-right': { icon: LUCIDE_ALL_ICONS.ChevronRight, canonicalId: 'chevron-right' },
  'squares-four': { icon: LUCIDE_ALL_ICONS.LayoutGrid, canonicalId: 'layout-grid' },
  'sliders-horizontal': { icon: LUCIDE_ALL_ICONS.SlidersHorizontal, canonicalId: 'sliders-horizontal' },
  'magnifying-glass': { icon: LUCIDE_ALL_ICONS.Search, canonicalId: 'search' },
  'magnifying-glass-minus': { icon: LUCIDE_ALL_ICONS.ZoomOut, canonicalId: 'zoom-out' },
  'magnifying-glass-plus': { icon: LUCIDE_ALL_ICONS.ZoomIn, canonicalId: 'zoom-in' },
  'x-circle-fill': { icon: LUCIDE_ALL_ICONS.CircleX, canonicalId: 'circle-x' },
  'push-pin': { icon: LUCIDE_ALL_ICONS.Pin, canonicalId: 'pin' },
  'arrow-square-out': { icon: LUCIDE_ALL_ICONS.ExternalLink, canonicalId: 'external-link' },
  'arrow-up-right': { icon: LUCIDE_ALL_ICONS.ArrowUpRight, canonicalId: 'arrow-up-right' },
  x: { icon: LUCIDE_ALL_ICONS.X, canonicalId: 'x' },
  copy: { icon: LUCIDE_ALL_ICONS.Copy, canonicalId: 'copy' },
  eye: { icon: LUCIDE_ALL_ICONS.Eye, canonicalId: 'eye' },
  check: { icon: LUCIDE_ALL_ICONS.Check, canonicalId: 'check' },
  'play-fill': { icon: LUCIDE_ALL_ICONS.Play, filled: true, canonicalId: 'play' },
  sun: { icon: LUCIDE_ALL_ICONS.Sun, canonicalId: 'sun' },
  moon: { icon: LUCIDE_ALL_ICONS.Moon, canonicalId: 'moon' },
  export: { icon: LUCIDE_ALL_ICONS.Upload, canonicalId: 'upload' },
  'flip-horizontal': { icon: FlipHorizontal2, canonicalId: 'flip-horizontal' },
  'corners-out': { icon: LUCIDE_ALL_ICONS.Maximize2, canonicalId: 'maximize-2' },
  command: { icon: LUCIDE_ALL_ICONS.Command, canonicalId: 'command' },
  folder: { icon: LUCIDE_ALL_ICONS.Folder, canonicalId: 'folder' },
  'pencil-simple': { icon: LUCIDE_ALL_ICONS.Pencil, canonicalId: 'pencil' },
  'arrow-counter-clockwise': { icon: LUCIDE_ALL_ICONS.RotateCcw, canonicalId: 'rotate-ccw' },
  'image-broken': { icon: LUCIDE_ALL_ICONS.ImageOff, canonicalId: 'image-off' },
  info: { icon: LUCIDE_ALL_ICONS.Info, canonicalId: 'info' },
  'dots-three': { icon: LUCIDE_ALL_ICONS.Ellipsis, canonicalId: 'ellipsis' },
  swatches: { icon: LUCIDE_ALL_ICONS.SwatchBook, canonicalId: 'swatch-book' },
  'link-simple': { icon: LUCIDE_ALL_ICONS.Link, canonicalId: 'link' },
  'film-strip': { icon: LUCIDE_ALL_ICONS.Film, canonicalId: 'film' },
  clipboard: { icon: LUCIDE_ALL_ICONS.Clipboard, canonicalId: 'clipboard' },
  'arrows-clockwise': { icon: LUCIDE_ALL_ICONS.RefreshCw, canonicalId: 'refresh-cw' },
  'download-simple': { icon: LUCIDE_ALL_ICONS.Download, canonicalId: 'download' },
  'caret-down': { icon: LUCIDE_ALL_ICONS.ChevronDown, canonicalId: 'chevron-down' },
  settings: { icon: LUCIDE_ALL_ICONS.Settings, canonicalId: 'settings' },
  'circle-half': { icon: LUCIDE_ALL_ICONS.Contrast, canonicalId: 'contrast' },
  flower: { icon: LUCIDE_ALL_ICONS.Flower2, canonicalId: 'flower-2' },
  wand: { icon: LUCIDE_ALL_ICONS.WandSparkles, canonicalId: 'wand-sparkles' },
};

export interface CollectionIconOption {
  id: string;
  label: string;
  searchText: string;
}

// Curated creative & design icons pinned first so the picker opens with top visual-vault choices,
// followed by the entire Lucide library (~2,180+ icons) searchable and scrollable.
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

export const COLLECTION_ICONS: CollectionIconOption[] = (() => {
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

  const remaining: CollectionIconOption[] = [];
  for (const pascalName of Object.keys(LUCIDE_ALL_ICONS)) {
    const id = pascalToKebab(pascalName);
    if (seen.has(id)) continue;
    seen.add(id);
    const label = pascalToLabel(pascalName);
    remaining.push({
      id,
      label,
      searchText: `${label} ${id} ${pascalName}`.toLowerCase(),
    });
  }
  remaining.sort((a, b) => a.label.localeCompare(b.label));

  return [...list, ...remaining];
})();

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
  const Icon =
    legacy?.icon ??
    LUCIDE_BY_KEBAB[name] ??
    LUCIDE_ALL_ICONS[name as keyof typeof LUCIDE_ALL_ICONS] ??
    LUCIDE_ALL_ICONS.Folder;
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
