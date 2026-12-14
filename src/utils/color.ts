// Perceptual weighted-RGB color distance helpers for Eagle-style visual color matching

export function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

// Redmean perceptual distance (0 = exact match, ~765 = black vs white)
export function colorDistanceHex(hexA: string, hexB: string): number {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return 9999;
  const rMean = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(
    (((512 + rMean) * dr * dr) >> 8) +
      4 * dg * dg +
      (((767 - rMean) * db * db) >> 8)
  );
}

// Minimum distance between a target hex and an asset's extracted palette
export function bestPaletteDistance(colors: string[], targetHex: string): number {
  let best = 9999;
  for (const hex of colors) {
    const d = colorDistanceHex(hex, targetHex);
    if (d < best) best = d;
  }
  return best;
}

export const COLOR_MATCH_THRESHOLD = 145;

// Curated monochrome-friendly vault palette quick swatches (derived from real asset spectrum)
export const QUICK_COLOR_SWATCHES = [
  { hex: '#0E0E10', label: 'Obsidian' },
  { hex: '#88887E', label: 'Slate Gray' },
  { hex: '#E7E2DD', label: 'Warm Chalk' },
  { hex: '#6DB8DF', label: 'Cerulean' },
  { hex: '#0E1D3E', label: 'Deep Cobalt' },
  { hex: '#806A50', label: 'Warm Oak' },
  { hex: '#015667', label: 'Teal' },
  { hex: '#ABB9AD', label: 'Mineral Sage' },
] as const;

export const TAG_PASTEL_COUNT = 8;

// Deterministic pastel palette slot per tag name so a tag keeps the same color everywhere
export function getTagPastelClass(tag: string): string {
  const key = tag.trim().toLowerCase();
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return `tag-pastel-${hash % TAG_PASTEL_COUNT}`;
}
