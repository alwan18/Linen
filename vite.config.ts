import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_ASSETS_SRC = path.resolve(__dirname, 'src-tauri/resources/seed-assets');
const MAX_PROXY_BYTES = 50 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 5;

const host = process.env.TAURI_DEV_HOST;
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function isDisallowedIpv4(host: string): boolean {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return true;
  if (a === 0 || a === 127 || a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isDisallowedIpv6(rawHost: string): boolean {
  const h = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === '::1' || h === '::' || h === '0:0:0:0:0:0:0:1' || h === '0:0:0:0:0:0:0:0') {
    return true;
  }
  // IPv4-mapped IPv6 dotted form: ::ffff:127.0.0.1
  const mappedDotted = h.match(/^(?:::ffff:|0:0:0:0:0:ffff:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mappedDotted) {
    return isDisallowedIpv4(mappedDotted[1]);
  }
  // IPv4-mapped IPv6 hex form (Node WHATWG URL normalizes ::ffff:127.0.0.1 to ::ffff:7f00:1)
  const mappedHex = h.match(/^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isDisallowedIpv4(ipv4);
  }
  // ULA fc00::/7
  if (/^f[cd][0-9a-f]{0,2}:/.test(h)) {
    return true;
  }
  // Link-local fe80::/10
  if (/^fe[89ab][0-9a-f]:/.test(h) || /^fe80:/.test(h)) {
    return true;
  }
  return false;
}

function isSafePublicHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) {
      return false;
    }
    if (h.includes(':') || (h.startsWith('[') && h.endsWith(']'))) {
      return !isDisallowedIpv6(h);
    }
    if (isDisallowedIpv4(h)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function safeFetch(
  initialUrl: string,
  init: RequestInit = {},
  maxHops = MAX_REDIRECT_HOPS
): Promise<{ res: Response; finalUrl: string }> {
  let currentUrl = initialUrl;
  let method = (init.method || 'GET').toUpperCase();
  let body = init.body;

  for (let hop = 0; hop <= maxHops; hop++) {
    if (!isSafePublicHttpUrl(currentUrl)) {
      throw new Error('Blocked unsafe or non-public URL');
    }
    const res = await fetch(currentUrl, {
      ...init,
      method,
      body,
      redirect: 'manual',
    });
    const isRedirect =
      res.status === 301 ||
      res.status === 302 ||
      res.status === 303 ||
      res.status === 307 ||
      res.status === 308;
    if (!isRedirect) {
      return { res, finalUrl: currentUrl };
    }
    const location = res.headers.get('location');
    await res.body?.cancel().catch(() => {});
    if (!location) {
      throw new Error('Redirect response missing Location header');
    }
    const nextUrl = new URL(location, currentUrl).toString();
    if (!isSafePublicHttpUrl(nextUrl)) {
      throw new Error('Blocked redirect to unsafe or non-public URL');
    }
    if (
      res.status === 303 ||
      ((res.status === 301 || res.status === 302) && method !== 'GET' && method !== 'HEAD')
    ) {
      method = 'GET';
      body = undefined;
    }
    currentUrl = nextUrl;
  }
  throw new Error('Too many redirects');
}

function isAllowedLocalOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

function decodeHtml(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&mdash;/g, '-')
    .replace(/&ndash;/g, '-')
    .replace(/&#8212;/g, '-')
    .replace(/&#8211;/g, '-');
}

function resolveRelativeUrl(candidate: string | null | undefined, baseUrl: string): string | null {
  if (!candidate) return null;
  const trimmed = decodeHtml(candidate.trim());
  if (
    !trimmed ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('#')
  ) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, baseUrl).toString();
    return isSafePublicHttpUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

const tagAttrReCache = new Map<string, RegExp>();
const metaReCache = new Map<string, RegExp>();
const linkHrefReCache = new Map<string, RegExp>();

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractTagAttr(tag: string, attr: string): string | null {
  let re = tagAttrReCache.get(attr);
  if (!re) {
    re = new RegExp(`\\b${escapeRegExp(attr)}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
    tagAttrReCache.set(attr, re);
  }
  const m = tag.match(re);
  const raw = m?.[1] ?? m?.[2] ?? m?.[3];
  return raw ? decodeHtml(raw.trim()) : null;
}

function extractMeta(html: string, key: string): string | null {
  let re = metaReCache.get(key);
  if (!re) {
    re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${escapeRegExp(key)}["'][^>]*>`,
      'i'
    );
    metaReCache.set(key, re);
  }
  const tag = html.match(re)?.[0];
  if (!tag) return null;
  return extractTagAttr(tag, 'content');
}

function extractHtmlTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m?.[1]) return '';
  return decodeHtml(m[1].replace(/\s+/g, ' ').trim());
}

function extractLinkHref(html: string, relValue: string): string | null {
  let re = linkHrefReCache.get(relValue);
  if (!re) {
    re = new RegExp(
      `<link[^>]+rel=["'][^"']*\\b${escapeRegExp(relValue)}\\b[^"']*["'][^>]*>`,
      'i'
    );
    linkHrefReCache.set(relValue, re);
  }
  const tag = html.match(re)?.[0];
  if (!tag) return null;
  return extractTagAttr(tag, 'href');
}

function pickBestFromSrcset(srcset: string): string | null {
  let bestUrl: string | null = null;
  let bestScore = -1;
  let i = 0;
  const len = srcset.length;

  while (i < len) {
    while (i < len && /[\s,]/.test(srcset[i])) i++;
    if (i >= len) break;

    const urlStart = i;
    while (i < len && !/\s/.test(srcset[i])) i++;
    let url = srcset.slice(urlStart, i);
    let descriptor = '';

    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
    } else {
      while (i < len && /\s/.test(srcset[i])) i++;
      const descStart = i;
      while (i < len && srcset[i] !== ',') i++;
      descriptor = srcset.slice(descStart, i).trim().split(/\s+/)[0] || '';
      if (i < len && srcset[i] === ',') i++;
    }

    if (!url) continue;
    let score = 1;
    if (/^\d+w$/i.test(descriptor)) score = parseInt(descriptor, 10);
    else if (/^\d+(\.\d+)?x$/i.test(descriptor)) score = parseFloat(descriptor) * 1000;
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = url;
    }
  }
  return bestUrl;
}

function isLikelyEmbedHtmlUrl(url: string): boolean {
  const lower = url.toLowerCase();
  const pathPart = lower.split('?')[0];
  if (
    lower.includes('youtube.com/embed') ||
    lower.includes('youtu.be/') ||
    lower.includes('player.vimeo.com/video') ||
    lower.includes('vimeo.com/moogaloop') ||
    lower.includes('dailymotion.com/embed') ||
    lower.includes('twitch.tv/') ||
    pathPart.endsWith('.html') ||
    pathPart.endsWith('.htm') ||
    pathPart.endsWith('.php') ||
    pathPart.endsWith('.swf')
  ) {
    return true;
  }
  return false;
}

function isLikelyJunkImageUrl(url: string): boolean {
  const lower = url.toLowerCase();
  const pathPart = lower.split('?')[0];
  return (
    pathPart.endsWith('.ico') ||
    lower.includes('favicon') ||
    lower.includes('apple-touch-icon') ||
    lower.includes('/sprite') ||
    lower.includes('1x1') ||
    lower.includes('spacer.') ||
    lower.includes('blank.gif') ||
    lower.includes('gravatar.com') ||
    lower.includes('/pixel.') ||
    lower.includes('doubleclick.net') ||
    lower.includes('analytics') ||
    lower.includes('details.so/og-inspo.png')
  );
}

interface JsonLdMedia {
  videoUrl: string | null;
  imageUrl: string | null;
  posterUrl: string | null;
  title: string | null;
  description: string | null;
}

function extractJsonLdMedia(html: string, baseUrl: string): JsonLdMedia {
  const result: JsonLdMedia = {
    videoUrl: null,
    imageUrl: null,
    posterUrl: null,
    title: null,
    description: null,
  };

  const scriptRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const pickStringUrl = (val: unknown): string | null => {
    if (typeof val === 'string') return resolveRelativeUrl(val, baseUrl);
    if (Array.isArray(val)) {
      for (const item of val) {
        const found = pickStringUrl(item);
        if (found) return found;
      }
    } else if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      return pickStringUrl(obj.contentUrl || obj.url);
    }
    return null;
  };

  const visit = (node: unknown) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    const rawType = obj['@type'];
    const types = (Array.isArray(rawType) ? rawType : [rawType])
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.toLowerCase());

    if (types.includes('videoobject')) {
      const vid = pickStringUrl(obj.contentUrl);
      if (vid && !isLikelyEmbedHtmlUrl(vid) && !result.videoUrl) {
        result.videoUrl = vid;
      }
      const thumb = pickStringUrl(obj.thumbnailUrl || obj.image);
      if (thumb && !result.posterUrl) result.posterUrl = thumb;
      if (typeof obj.name === 'string' && obj.name.trim() && !result.title) {
        result.title = decodeHtml(obj.name.trim());
      }
      if (typeof obj.description === 'string' && obj.description.trim() && !result.description) {
        result.description = decodeHtml(obj.description.trim());
      }
    } else if (types.includes('imageobject')) {
      const img = pickStringUrl(obj.contentUrl || obj.url);
      if (img && !isLikelyJunkImageUrl(img) && !result.imageUrl) {
        result.imageUrl = img;
      }
      if (typeof obj.name === 'string' && obj.name.trim() && !result.title) {
        result.title = decodeHtml(obj.name.trim());
      }
    } else {
      if (obj.video) visit(obj.video);
      if (obj.image && !result.imageUrl) {
        const img = pickStringUrl(obj.image);
        if (img && !isLikelyJunkImageUrl(img)) {
          result.imageUrl = img;
        }
      }
      if (obj['@graph']) visit(obj['@graph']);
    }
  };

  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    try {
      visit(JSON.parse(raw));
    } catch {
      // ignore malformed JSON-LD block
    }
  }
  return result;
}

function extractInlineVideo(html: string, baseUrl: string): { videoUrl: string; posterUrl: string | null } | null {
  const videoRe = /<video\b([^>]*)>([\s\S]*?)<\/video>/gi;
  let best: { videoUrl: string; posterUrl: string | null; score: number } | null = null;
  let match: RegExpExecArray | null;

  while ((match = videoRe.exec(html)) !== null) {
    const openAttrs = match[1] || '';
    const inner = match[2] || '';
    const posterUrl = resolveRelativeUrl(extractTagAttr(openAttrs, 'poster'), baseUrl);
    const isHero = /data-inspo-hero-media|hero|featured|main|detail/i.test(openAttrs);

    const candidates: Array<{ url: string; score: number }> = [];
    const directSrc = resolveRelativeUrl(
      extractTagAttr(openAttrs, 'src') || extractTagAttr(openAttrs, 'data-src'),
      baseUrl
    );
    if (directSrc && !isLikelyEmbedHtmlUrl(directSrc)) {
      const lower = directSrc.toLowerCase().split('?')[0];
      if (/\.(mp4|webm|mov|m4v)$/.test(lower) || lower.includes('stream.mux.com/')) {
        candidates.push({ url: directSrc, score: isHero ? 100 : 60 });
      }
    }

    const sourceRe = /<source\b([^>]*)>/gi;
    let srcMatch: RegExpExecArray | null;
    while ((srcMatch = sourceRe.exec(inner)) !== null) {
      const sAttrs = srcMatch[1] || '';
      const rawSrc = extractTagAttr(sAttrs, 'src') || extractTagAttr(sAttrs, 'data-src');
      const resolved = resolveRelativeUrl(rawSrc, baseUrl);
      if (!resolved || isLikelyEmbedHtmlUrl(resolved)) continue;
      const sType = (extractTagAttr(sAttrs, 'type') || '').toLowerCase();
      const sMedia = (extractTagAttr(sAttrs, 'media') || '').toLowerCase();
      const lowerPath = resolved.toLowerCase().split('?')[0];
      const isHls = lowerPath.endsWith('.m3u8') || sType.includes('mpegurl');
      if (isHls && !resolved.includes('stream.mux.com/')) continue;

      const isVideoSrc =
        /\.(mp4|webm|mov|m4v)$/.test(lowerPath) ||
        sType.startsWith('video/') ||
        resolved.includes('stream.mux.com/');
      if (!isVideoSrc) continue;

      let score = isHero ? 100 : 60;
      if (lowerPath.endsWith('.mp4') || sType.includes('mp4')) score += 20;
      if (/max-width/i.test(sMedia) || /\/small[-_]/i.test(lowerPath)) score -= 25;
      if (/\/big[-_]|1080|1440|hd|high/i.test(lowerPath)) score += 15;
      candidates.push({ url: resolved, score });
    }

    for (const c of candidates) {
      if (!best || c.score > best.score) {
        best = { videoUrl: c.url, posterUrl, score: c.score };
      }
    }
  }

  return best ? { videoUrl: best.videoUrl, posterUrl: best.posterUrl } : null;
}

function extractHeroImageFallback(html: string, baseUrl: string): string | null {
  const imgRe = /<img\b([^>]*)>/gi;
  let bestUrl: string | null = null;
  let bestScore = -1;
  let match: RegExpExecArray | null;

  while ((match = imgRe.exec(html)) !== null) {
    const attrs = match[1] || '';
    const srcset = extractTagAttr(attrs, 'srcset') || extractTagAttr(attrs, 'data-srcset');
    const raw =
      (srcset ? pickBestFromSrcset(srcset) : null) ||
      extractTagAttr(attrs, 'src') ||
      extractTagAttr(attrs, 'data-src') ||
      extractTagAttr(attrs, 'data-original');
    const resolved = resolveRelativeUrl(raw, baseUrl);
    if (!resolved || isLikelyJunkImageUrl(resolved)) continue;
    const lowerPath = resolved.toLowerCase().split('?')[0];
    if (lowerPath.endsWith('.svg')) continue;

    const w = parseInt(extractTagAttr(attrs, 'width') || '0', 10) || 0;
    const h = parseInt(extractTagAttr(attrs, 'height') || '0', 10) || 0;
    if ((w > 0 && w < 80) || (h > 0 && h < 80)) continue;

    let score = 20;
    if (/data-inspo-hero-media|fetchpriority=["']high["']/i.test(attrs)) score += 80;
    if (/hero|featured|cover|main|detail|artwork|preview/i.test(attrs)) score += 25;
    if (w >= 400 || h >= 300) score += 30;
    else if (w >= 200 || h >= 200) score += 15;
    if (/\.(jpg|jpeg|webp|png|avif)$/i.test(lowerPath)) score += 10;

    if (score > bestScore) {
      bestScore = score;
      bestUrl = resolved;
    }
  }

  return bestUrl;
}

async function normalizeMuxUrl(rawUrl: string): Promise<string> {
  const muxMatch = rawUrl.match(/^https:\/\/stream\.mux\.com\/([A-Za-z0-9]+)\.m3u8/i);
  if (!muxMatch) return rawUrl;
  const playbackId = muxMatch[1];
  for (const quality of ['high.mp4', 'medium.mp4', 'low.mp4']) {
    const candidate = `https://stream.mux.com/${playbackId}/${quality}`;
    try {
      const { res: check } = await safeFetch(candidate, {
        method: 'HEAD',
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(4000),
      });
      await check.body?.cancel().catch(() => {});
      if (check.ok) return candidate;
    } catch {
      // try next quality
    }
  }
  return rawUrl;
}

function extractUrls(html: string, mustContain: string, exts: string[]): string[] {
  const normalized = html.replace(/\\u002F/g, '/').replace(/\\\//g, '/');
  const matches = normalized.match(/https:\/\/[^"'<>\s)\]]+/g) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  const needle = mustContain.toLowerCase();
  for (const raw of matches) {
    const clean = raw.replace(/\\+$/, '');
    const lower = clean.toLowerCase();
    const pathPart = lower.split('?')[0];
    if ((!needle || lower.includes(needle)) && exts.some((ext) => pathPart.endsWith(ext))) {
      if (!seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
  }
  return out;
}

function inferExt(url: string, contentType = ''): { ext: string; isVideo: boolean } {
  const path = url.split('?')[0].toLowerCase();
  const ct = contentType.toLowerCase();
  if (path.endsWith('.mp4') || path.endsWith('.m4v') || ct.includes('video/mp4')) return { ext: 'MP4', isVideo: true };
  if (path.endsWith('.webm') || ct.includes('video/webm')) return { ext: 'WEBM', isVideo: true };
  if (path.endsWith('.mov') || ct.includes('video/quicktime')) return { ext: 'MOV', isVideo: true };
  if (path.endsWith('.png') || ct.includes('image/png')) return { ext: 'PNG', isVideo: false };
  if (path.endsWith('.webp') || ct.includes('image/webp')) return { ext: 'WEBP', isVideo: false };
  if (path.endsWith('.avif') || ct.includes('image/avif')) return { ext: 'AVIF', isVideo: false };
  if (path.endsWith('.gif') || ct.includes('image/gif')) return { ext: 'GIF', isVideo: false };
  if (path.endsWith('.svg') || ct.includes('image/svg')) return { ext: 'SVG', isVideo: false };
  return { ext: 'JPG', isVideo: false };
}

function detectSite(url: string): string {
  const lower = url.toLowerCase();
  if (
    lower.includes('details.so') ||
    lower.includes('inspiration-library.b-cdn.net') ||
    lower.includes('inspo-sec-9072.b-cdn.net')
  ) {
    return 'Details.so';
  }
  if (lower.includes('cosmos.so') || lower.includes('cosmos.co') || lower.includes('cdn.cosmos.so')) return 'Cosmos';
  if (lower.includes('designeer.xyz')) return 'Designeer';
  if (lower.includes('recent.design')) return 'Recent';
  if (lower.includes('savee.com') || lower.includes('savee.it') || lower.includes('savee-cdn.com')) return 'Savee';
  if (lower.includes('pinterest.') || lower.includes('pin.it') || lower.includes('pinimg.com')) return 'Pinterest';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'Web';
  }
}

function cleanTitle(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/\s*design inspiration\s*\|\s*Details\.so$/i, '')
    .replace(/\s*\|\s*Details\.so$/i, '')
    .replace(/\s*\|\s*Designeer$/i, '')
    .replace(/\s*[—-]\s*Recent$/i, '')
    .replace(/\s*[|-]\s*Savee$/i, '')
    .replace(/\s*(\||on)\s*Pinterest$/i, '')
    .replace(/\s*[|/·-]\s*Cosmos$/i, '')
    .replace(/\s*—\s*/g, ' - ')
    .trim();
  if (!cleaned || /^found on cosmos$/i.test(cleaned)) return fallback;
  return cleaned.slice(0, 90);
}

function extractCosmosElementId(rawUrl: string): number | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('cosmos.so') && !host.includes('cosmos.co')) return null;
    const pathMatch = parsed.pathname.match(/\/e\/(\d+)/);
    if (pathMatch) return Number(pathMatch[1]);
    const paramId = parsed.searchParams.get('elementId') || parsed.searchParams.get('element');
    if (paramId && /^\d+$/.test(paramId)) return Number(paramId);
  } catch {
    // ignore invalid URL
  }
  return null;
}

async function resolveCosmosElement(elementId: number, canonicalUrl: string) {
  const query = `query($id: ElementId!) {
    elementView(elementId: $id) {
      element {
        __typename
        ... on ElementWithMediaTile {
          media {
            __typename
            url
            width
            height
            ... on Video {
              thumbnail { url }
              duration
              mux { mp4Url(quality: MEDIUM) }
            }
            ... on AnimatedImage {
              video { url }
            }
          }
        }
      }
    }
  }`;

  const gqlRes = await fetch('https://api.cosmos.so/graphql', {
    method: 'POST',
    headers: {
      'User-Agent': BROWSER_UA,
      'Content-Type': 'application/json',
      Origin: 'https://www.cosmos.so',
      Referer: 'https://www.cosmos.so/',
    },
    body: JSON.stringify({ query, variables: { id: elementId } }),
    signal: AbortSignal.timeout(10000),
  });
  if (!gqlRes.ok) return null;

  const json = (await gqlRes.json()) as {
    data?: {
      elementView?: {
        element?: {
          media?: {
            __typename?: string;
            url?: string;
            width?: number;
            height?: number;
            duration?: number;
            thumbnail?: { url?: string } | null;
            mux?: { mp4Url?: string } | null;
            video?: { url?: string } | null;
          } | null;
        } | null;
      } | null;
    };
  };

  const media = json.data?.elementView?.element?.media;
  if (!media) return null;

  if (media.__typename === 'Video') {
    const bestVid = media.url || media.mux?.mp4Url;
    if (bestVid) {
      const { ext } = inferExt(bestVid, 'video/mp4');
      return {
        kind: 'video' as const,
        mediaUrl: bestVid,
        posterUrl: media.thumbnail?.url || null,
        title: 'Cosmos video',
        notes: '',
        sourceUrl: canonicalUrl,
        sourceSite: 'Cosmos',
        ext,
        width: media.width || null,
        height: media.height || null,
        durationSec: typeof media.duration === 'number' && media.duration > 0 ? media.duration : null,
      };
    }
  }

  if (media.__typename === 'AnimatedImage' && media.video?.url) {
    const { ext } = inferExt(media.video.url, 'video/mp4');
    return {
      kind: 'video' as const,
      mediaUrl: media.video.url,
      posterUrl: media.url || null,
      title: 'Cosmos video',
      notes: '',
      sourceUrl: canonicalUrl,
      sourceSite: 'Cosmos',
      ext,
      width: media.width || null,
      height: media.height || null,
      durationSec: null,
    };
  }

  if (media.url) {
    const { ext, isVideo } = inferExt(media.url, 'image/jpeg');
    return {
      kind: isVideo ? ('video' as const) : ('image' as const),
      mediaUrl: media.url,
      posterUrl: null,
      title: isVideo ? 'Cosmos video' : 'Cosmos visual',
      notes: '',
      sourceUrl: canonicalUrl,
      sourceSite: 'Cosmos',
      ext,
      width: media.width || null,
      height: media.height || null,
      durationSec: null,
    };
  }

  return null;
}

async function resolveRemoteMedia(inputUrl: string) {
  let rawUrl = inputUrl.trim();
  if (!isSafePublicHttpUrl(rawUrl)) {
    throw new Error('Only public http(s) URLs are supported');
  }

  // Normalize cosmos.co typo -> www.cosmos.so
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() === 'cosmos.co' || parsed.hostname.toLowerCase() === 'www.cosmos.co') {
      parsed.hostname = 'www.cosmos.so';
      rawUrl = parsed.toString();
    }
  } catch {
    // keep rawUrl
  }

  // Normalize Mux HLS (.m3u8) links to direct MP4 so HTML5 <video> plays natively
  rawUrl = await normalizeMuxUrl(rawUrl);

  // 0. Cosmos element URL (cosmos.so/e/<id> or cosmos.co/e/<id>) via Cosmos GraphQL API
  const cosmosId = extractCosmosElementId(rawUrl);
  if (cosmosId) {
    try {
      const canonical = `https://www.cosmos.so/e/${cosmosId}`;
      const resolved = await resolveCosmosElement(cosmosId, canonical);
      if (resolved) {
        return resolved;
      }
    } catch {
      // fall through to HTML extraction
    }
  }

  // 1. Direct media check via HEAD
  try {
    const { res: headRes, finalUrl } = await safeFetch(rawUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(8000),
    });
    const ct = headRes.headers.get('content-type') || '';
    await headRes.body?.cancel().catch(() => {});
    if (ct.startsWith('image/') || ct.startsWith('video/')) {
      const { ext, isVideo } = inferExt(finalUrl, ct);
      const sourceSite = detectSite(finalUrl);
      const rawFile = finalUrl.split('?')[0].split('/').pop() || '';
      let decodedFile = rawFile;
      try {
        decodedFile = decodeURIComponent(rawFile);
      } catch {
        // keep raw filename if percent-encoding is malformed
      }
      const stem =
        decodedFile
          .replace(/\.[^.]+$/, '')
          .replace(/[-_]+/g, ' ')
          .trim() || `${sourceSite} capture`;
      return {
        kind: isVideo ? 'video' : 'image',
        mediaUrl: finalUrl,
        posterUrl: null as string | null,
        title: cleanTitle(stem, `${sourceSite} capture`),
        notes: '',
        sourceUrl: finalUrl,
        sourceSite,
        ext,
        width: null as number | null,
        height: null as number | null,
      };
    }
  } catch {
    // Fall through to GET HTML
  }

  const { res: pageRes, finalUrl } = await safeFetch(rawUrl, {
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!pageRes.ok) {
    await pageRes.body?.cancel().catch(() => {});
    throw new Error(`HTTP ${pageRes.status} fetching URL`);
  }
  const ct = (pageRes.headers.get('content-type') || '').toLowerCase();
  if (ct.startsWith('image/') || ct.startsWith('video/')) {
    await pageRes.body?.cancel().catch(() => {});
    const { ext, isVideo } = inferExt(finalUrl, ct);
    const sourceSite = detectSite(finalUrl);
    return {
      kind: isVideo ? 'video' : 'image',
      mediaUrl: finalUrl,
      posterUrl: null,
      title: `${sourceSite} capture`,
      notes: '',
      sourceUrl: finalUrl,
      sourceSite,
      ext,
      width: null,
      height: null,
    };
  }

  const html = (await pageRes.text()).slice(0, 4_000_000);
  const lowerUrl = finalUrl.toLowerCase();
  const sourceSite = detectSite(finalUrl);
  const pageTitle =
    extractMeta(html, 'og:title') || extractMeta(html, 'twitter:title') || extractHtmlTitle(html) || '';
  const ogDesc =
    extractMeta(html, 'og:description') ||
    extractMeta(html, 'twitter:description') ||
    extractMeta(html, 'description') ||
    '';
  const rawOgImage =
    extractMeta(html, 'og:image:secure_url') ||
    extractMeta(html, 'og:image:url') ||
    extractMeta(html, 'og:image') ||
    extractMeta(html, 'twitter:image') ||
    extractMeta(html, 'twitter:image:src') ||
    extractLinkHref(html, 'image_src');
  const ogImage = resolveRelativeUrl(rawOgImage, finalUrl);
  const rawOgVideo =
    extractMeta(html, 'og:video:secure_url') ||
    extractMeta(html, 'og:video:url') ||
    extractMeta(html, 'og:video') ||
    extractMeta(html, 'twitter:player:stream');
  const ogVideo = resolveRelativeUrl(rawOgVideo, finalUrl);
  const ogW = Number(extractMeta(html, 'og:image:width')) || null;
  const ogH = Number(extractMeta(html, 'og:image:height')) || null;
  const ogTitle = pageTitle;

  // Details.so (details.so/inspo/<slug>)
  if (lowerUrl.includes('details.so')) {
    const jsonLd = extractJsonLdMedia(html, finalUrl);
    const heroPosterTag = html.match(/<img\b[^>]*data-inspo-video-poster[^>]*>/i)?.[0] || '';
    const heroPoster =
      resolveRelativeUrl(extractTagAttr(heroPosterTag, 'src'), finalUrl) ||
      jsonLd.posterUrl ||
      (ogImage && !isLikelyJunkImageUrl(ogImage) ? ogImage : null);

    // 1. Check explicit hero video block or VideoObject JSON-LD
    const heroVideoMatch = html.match(/<video\b[^>]*data-inspo-hero-media[^>]*>([\s\S]*?)<\/video>/i);
    let detailsVideoUrl: string | null = jsonLd.videoUrl;
    if (!detailsVideoUrl && heroVideoMatch) {
      const heroInline = extractInlineVideo(heroVideoMatch[0], finalUrl);
      detailsVideoUrl = heroInline?.videoUrl || null;
    }
    if (detailsVideoUrl) {
      const resolvedVid = await normalizeMuxUrl(detailsVideoUrl);
      const { ext } = inferExt(resolvedVid, 'video/mp4');
      return {
        kind: 'video',
        mediaUrl: resolvedVid,
        posterUrl: heroPoster,
        title: cleanTitle(ogTitle || jsonLd.title || '', 'Details.so motion'),
        notes: ogDesc || jsonLd.description || '',
        sourceUrl: finalUrl,
        sourceSite: 'Details.so',
        ext,
        width: ogW,
        height: ogH,
      };
    }

    // 2. Check explicit hero image (avoids generic details.so/og-inspo.png banner)
    const heroImgTag = html.match(/<img\b[^>]*data-inspo-hero-media[^>]*>/i)?.[0] || '';
    const heroImgUrl = resolveRelativeUrl(extractTagAttr(heroImgTag, 'src'), finalUrl);
    if (heroImgUrl && !isLikelyJunkImageUrl(heroImgUrl)) {
      const { ext } = inferExt(heroImgUrl, 'image/jpeg');
      return {
        kind: 'image',
        mediaUrl: heroImgUrl,
        posterUrl: null,
        title: cleanTitle(ogTitle || jsonLd.title || '', 'Details.so inspiration'),
        notes: ogDesc || jsonLd.description || '',
        sourceUrl: finalUrl,
        sourceSite: 'Details.so',
        ext,
        width: null,
        height: null,
      };
    }
  }

  // Designeer (designeer.xyz/finds/<slug>)
  if (lowerUrl.includes('designeer.xyz')) {
    const slug = finalUrl.split('/finds/')[1]?.split(/[?#/]/)[0] || '';
    if (slug) {
      const vids = extractUrls(html, slug, ['.mp4', '.webm', '.mov']);
      const bestVid = vids.find((v) => !v.includes('-tile.')) || vids[0];
      if (bestVid) {
        const { ext } = inferExt(bestVid, 'video/mp4');
        return {
          kind: 'video',
          mediaUrl: bestVid,
          posterUrl: ogImage,
          title: cleanTitle(ogTitle, 'Designeer motion'),
          notes: ogDesc,
          sourceUrl: finalUrl,
          sourceSite,
          ext,
          width: ogW,
          height: ogH,
        };
      }
      const imgs = extractUrls(html, slug, ['.webp', '.jpg', '.jpeg', '.png']).filter(
        (u) => !u.includes('avatar')
      );
      const bestImg = imgs[0] || ogImage;
      if (bestImg) {
        const { ext } = inferExt(bestImg, 'image/webp');
        return {
          kind: 'image',
          mediaUrl: bestImg,
          posterUrl: null,
          title: cleanTitle(ogTitle, 'Designeer find'),
          notes: ogDesc,
          sourceUrl: finalUrl,
          sourceSite,
          ext,
          width: ogW,
          height: ogH,
        };
      }
    }
  }

  // Recent (recent.design/i/<id>-<slug>)
  if (lowerUrl.includes('recent.design')) {
    const itemId = finalUrl.split('/i/')[1]?.split(/[-?#/]/)[0] || '';
    if (itemId) {
      const prefix = `/items/${itemId}/`;
      const vids = extractUrls(html, prefix, ['.mp4', '.webm', '.mov']);
      const bestVid = vids.find((v) => /1080|1440|1920/.test(v)) || vids[vids.length - 1];
      const posters = extractUrls(html, prefix, ['.webp', '.png', '.jpg', '.jpeg']);
      const bestPoster = posters.find((p) => p.includes('1080')) || posters[posters.length - 1] || ogImage;
      if (bestVid) {
        const { ext } = inferExt(bestVid, 'video/mp4');
        return {
          kind: 'video',
          mediaUrl: bestVid,
          posterUrl: bestPoster,
          title: cleanTitle(ogTitle, 'Recent motion'),
          notes: ogDesc,
          sourceUrl: finalUrl,
          sourceSite,
          ext,
          width: ogW,
          height: ogH,
        };
      }
      if (bestPoster) {
        const { ext } = inferExt(bestPoster, 'image/webp');
        return {
          kind: 'image',
          mediaUrl: bestPoster,
          posterUrl: null,
          title: cleanTitle(ogTitle, 'Recent design'),
          notes: ogDesc,
          sourceUrl: finalUrl,
          sourceSite,
          ext,
          width: ogW,
          height: ogH,
        };
      }
    }
  }

  // Savee (savee.com / savee.it)
  if (lowerUrl.includes('savee.com') || lowerUrl.includes('savee.it')) {
    const vids = extractUrls(html, 'savee-cdn.com', ['.mp4', '.webm', '.mov']);
    const bestVid = ogVideo || vids[0];
    if (bestVid) {
      const { ext } = inferExt(bestVid, 'video/mp4');
      return {
        kind: 'video',
        mediaUrl: bestVid,
        posterUrl: ogImage,
        title: cleanTitle(ogTitle, 'Savee motion'),
        notes: ogDesc,
        sourceUrl: finalUrl,
        sourceSite,
        ext,
        width: ogW,
        height: ogH,
      };
    }
    const imgs = extractUrls(html, 'savee-cdn.com', ['.jpg', '.jpeg', '.png', '.webp', '.gif']);
    const bestImg = imgs.find((u) => u.includes('dr.savee-cdn.com') || u.includes('original')) || ogImage;
    if (bestImg) {
      const { ext } = inferExt(bestImg, 'image/jpeg');
      return {
        kind: 'image',
        mediaUrl: bestImg,
        posterUrl: null,
        title: cleanTitle(ogTitle, 'Savee visual'),
        notes: ogDesc,
        sourceUrl: finalUrl,
        sourceSite,
        ext,
        width: ogW,
        height: ogH,
      };
    }
  }

  // Pinterest (pinterest.com / pin.it / regional *.pinterest.*)
  if (lowerUrl.includes('pinterest.')) {
    const pinIdMatch = finalUrl.match(/\/pin\/(?:[^/?#]*--)?(\d{6,24})/i);
    const pinId = pinIdMatch?.[1] || '';

    type PinVideoCandidate = {
      url: string;
      thumbnail: string | null;
      width: number | null;
      height: number | null;
      durationSec: number | null;
      score: number;
    };

    const mp4Candidates: PinVideoCandidate[] = [];
    const hlsCandidates: PinVideoCandidate[] = [];
    let pwsTitle = '';
    let pwsDesc = '';
    let pwsImage: string | null = null;
    let pwsW: number | null = null;
    let pwsH: number | null = null;

    const collectVideoList = (videoList: unknown) => {
      if (!videoList || typeof videoList !== 'object') return;
      for (const [key, entry] of Object.entries(videoList as Record<string, unknown>)) {
        if (!entry || typeof entry !== 'object') continue;
        const v = entry as Record<string, unknown>;
        const rawUrl = typeof v.url === 'string' ? v.url : '';
        if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
        const lower = rawUrl.toLowerCase().split('?')[0];
        const w = typeof v.width === 'number' && v.width > 0 ? v.width : null;
        const h = typeof v.height === 'number' && v.height > 0 ? v.height : null;
        const rawDur = typeof v.duration === 'number' && v.duration > 0 ? v.duration : null;
        const durationSec = rawDur ? (rawDur > 600 ? rawDur / 1000 : rawDur) : null;
        const thumb = typeof v.thumbnail === 'string' && /^https?:\/\//i.test(v.thumbnail) ? v.thumbnail : null;
        let score = (w && h ? Math.min(w * h, 4_000_000) / 1000 : 100);
        if (/720p|1080p|V_720P|V_EXP7/i.test(key) || /720p|1080p/i.test(lower)) score += 5000;
        if (lower.endsWith('.mp4') || lower.endsWith('.webm') || lower.endsWith('.mov')) {
          mp4Candidates.push({ url: rawUrl, thumbnail: thumb, width: w, height: h, durationSec, score });
        } else if (lower.endsWith('.m3u8')) {
          hlsCandidates.push({ url: rawUrl, thumbnail: thumb, width: w, height: h, durationSec, score });
        }
      }
    };

    // 1. Structured __PWS_INITIAL_PROPS__ / __PWS_DATA__ extraction (handles standard + Idea/Story + Carousel videos)
    const pwsRe = /<script[^>]+id=["'](?:__PWS_INITIAL_PROPS__|__PWS_DATA__)["'][^>]*>([\s\S]*?)<\/script>/gi;
    let pwsMatch: RegExpExecArray | null;
    while ((pwsMatch = pwsRe.exec(html)) !== null) {
      const rawJson = pwsMatch[1]?.trim();
      if (!rawJson) continue;
      try {
        const parsed = JSON.parse(rawJson) as Record<string, unknown>;
        const redux =
          (parsed.initialReduxState as Record<string, unknown> | undefined) ||
          ((parsed.props as Record<string, unknown> | undefined)?.initialReduxState as
            | Record<string, unknown>
            | undefined);
        const pinsMap = redux?.pins as Record<string, Record<string, unknown>> | undefined;
        const pinObj = (pinId && pinsMap?.[pinId]) || (pinsMap ? Object.values(pinsMap)[0] : undefined);
        if (pinObj && typeof pinObj === 'object') {
          if (!pwsTitle) {
            const t = pinObj.title || pinObj.grid_title || pinObj.seo_title;
            if (typeof t === 'string' && t.trim()) pwsTitle = decodeHtml(t.trim());
          }
          if (!pwsDesc) {
            const d = pinObj.description || pinObj.grid_description || pinObj.seo_description;
            if (typeof d === 'string' && d.trim()) pwsDesc = decodeHtml(d.trim());
          }
          const images = pinObj.images as Record<string, Record<string, unknown>> | undefined;
          const origImg = images?.orig || images?.['736x'] || images?.['564x'];
          if (origImg && typeof origImg.url === 'string' && !pwsImage) {
            pwsImage = origImg.url;
            if (typeof origImg.width === 'number') pwsW = origImg.width;
            if (typeof origImg.height === 'number') pwsH = origImg.height;
          }
          const videos = pinObj.videos as Record<string, unknown> | undefined;
          if (videos?.video_list) collectVideoList(videos.video_list);

          const story = pinObj.story_pin_data as Record<string, unknown> | undefined;
          const pages = Array.isArray(story?.pages) ? (story.pages as Record<string, unknown>[]) : [];
          for (const page of pages) {
            const blocks = Array.isArray(page?.blocks) ? (page.blocks as Record<string, unknown>[]) : [];
            for (const block of blocks) {
              const bVid = block?.video as Record<string, unknown> | undefined;
              if (bVid?.video_list) collectVideoList(bVid.video_list);
            }
          }

          const carousel = pinObj.carousel_data as Record<string, unknown> | undefined;
          const slots = Array.isArray(carousel?.carousel_slots)
            ? (carousel.carousel_slots as Record<string, unknown>[])
            : [];
          for (const slot of slots) {
            const sVid = slot?.videos as Record<string, unknown> | undefined;
            if (sVid?.video_list) collectVideoList(sVid.video_list);
          }
        }
      } catch {
        // ignore malformed script JSON
      }
    }

    // 2. HTML fallback scan for pinimg.com MP4 / M3U8 URLs
    for (const mp4 of extractUrls(html, 'pinimg.com', ['.mp4', '.webm', '.mov'])) {
      if (!mp4Candidates.some((c) => c.url === mp4)) {
        mp4Candidates.push({
          url: mp4,
          thumbnail: null,
          width: null,
          height: null,
          durationSec: null,
          score: /720p|1080p/i.test(mp4) ? 4000 : 1000,
        });
      }
    }
    for (const m3u8 of extractUrls(html, 'pinimg.com', ['.m3u8'])) {
      if (!hlsCandidates.some((c) => c.url === m3u8)) {
        hlsCandidates.push({
          url: m3u8,
          thumbnail: null,
          width: null,
          height: null,
          durationSec: null,
          score: 500,
        });
      }
    }

    mp4Candidates.sort((a, b) => b.score - a.score);
    let chosenVideo: PinVideoCandidate | null = mp4Candidates[0] || null;

    // 3. If Pinterest only listed an HLS .m3u8 stream, derive and probe the sibling MP4 file
    if (!chosenVideo && hlsCandidates.length > 0) {
      hlsCandidates.sort((a, b) => b.score - a.score);
      const hls = hlsCandidates[0];
      const derivedMp4s = Array.from(
        new Set([
          hls.url.replace(/\/hls\//i, '/720p/').replace(/\.m3u8(\?.*)?$/i, '.mp4'),
          hls.url.replace(/\/iht\/hls\//i, '/mc/720p/').replace(/\.m3u8(\?.*)?$/i, '.mp4'),
          hls.url.replace(/\/mc\/hls\//i, '/iht/720p/').replace(/\.m3u8(\?.*)?$/i, '.mp4'),
          hls.url.replace(/\/hls\//i, '/expmp4/').replace(/\.m3u8(\?.*)?$/i, '.mp4'),
        ])
      ).filter((u) => u !== hls.url && u.endsWith('.mp4'));

      for (const candidateMp4 of derivedMp4s) {
        if (!isSafePublicHttpUrl(candidateMp4)) continue;
        try {
          const { res: check } = await safeFetch(candidateMp4, {
            method: 'HEAD',
            headers: { 'User-Agent': BROWSER_UA },
            signal: AbortSignal.timeout(4000),
          });
          await check.body?.cancel().catch(() => {});
          const ctCheck = (check.headers.get('content-type') || '').toLowerCase();
          if (check.ok && (ctCheck.startsWith('video/') || ctCheck.includes('octet-stream'))) {
            chosenVideo = { ...hls, url: candidateMp4 };
            break;
          }
        } catch {
          // try next derived variant
        }
      }
    }

    if (chosenVideo) {
      const { ext } = inferExt(chosenVideo.url, 'video/mp4');
      return {
        kind: 'video',
        mediaUrl: chosenVideo.url,
        posterUrl: chosenVideo.thumbnail || pwsImage || ogImage,
        title: cleanTitle(pwsTitle || ogTitle, 'Pinterest video'),
        notes: pwsDesc || ogDesc,
        sourceUrl: finalUrl,
        sourceSite,
        ext,
        width: chosenVideo.width || pwsW || ogW,
        height: chosenVideo.height || pwsH || ogH,
        durationSec: chosenVideo.durationSec,
      };
    }

    const bestPinImage = pwsImage || ogImage;
    if (bestPinImage) {
      const hiRes = bestPinImage.replace(/\/(236x|474x|564x|736x)\//, '/originals/');
      let chosen = bestPinImage;
      if (hiRes !== bestPinImage && isSafePublicHttpUrl(hiRes)) {
        try {
          const { res: check } = await safeFetch(hiRes, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
          await check.body?.cancel().catch(() => {});
          if (check.ok) chosen = hiRes;
        } catch {
          // keep bestPinImage
        }
      }
      const { ext } = inferExt(chosen, 'image/jpeg');
      return {
        kind: 'image',
        mediaUrl: chosen,
        posterUrl: null,
        title: cleanTitle(pwsTitle || ogTitle, 'Pinterest pin'),
        notes: pwsDesc || ogDesc,
        sourceUrl: finalUrl,
        sourceSite,
        ext,
        width: pwsW || ogW,
        height: pwsH || ogH,
      };
    }

    // 4. Fallback to Pinterest's official public Pidgets endpoint when HTML lacked pin data
    if (pinId) {
      try {
        const pidgetRes = await fetch(
          `https://widgets.pinterest.com/v3/pidgets/pins/info/?pin_ids=${encodeURIComponent(pinId)}`,
          {
            headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
            signal: AbortSignal.timeout(8000),
          }
        );
        if (pidgetRes.ok) {
          const pj = (await pidgetRes.json()) as {
            data?: Array<{
              description?: string;
              images?: Record<string, { url?: string; width?: number; height?: number }>;
              rich_metadata?: { title?: string; description?: string };
            }>;
          };
          const item = pj.data?.[0];
          const rawImg = item?.images?.['564x']?.url || item?.images?.['237x']?.url || '';
          if (rawImg) {
            const hiRes = rawImg.replace(/\/(236x|237x|474x|564x|736x)\//, '/originals/');
            let chosen = rawImg;
            if (isSafePublicHttpUrl(hiRes)) {
              try {
                const { res: check } = await safeFetch(hiRes, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
                await check.body?.cancel().catch(() => {});
                if (check.ok) chosen = hiRes;
              } catch {
                // keep rawImg
              }
            }
            const { ext } = inferExt(chosen, 'image/jpeg');
            return {
              kind: 'image',
              mediaUrl: chosen,
              posterUrl: null,
              title: cleanTitle(item?.rich_metadata?.title || item?.description || '', 'Pinterest pin'),
              notes: item?.rich_metadata?.description || item?.description || '',
              sourceUrl: finalUrl,
              sourceSite,
              ext,
              width: null,
              height: null,
            };
          }
        }
      } catch {
        // fall through to universal extractor
      }
    }
  }

  // Universal website extraction fallback (works on any public URL):
  // 1. JSON-LD VideoObject
  const jsonLd = extractJsonLdMedia(html, finalUrl);
  if (jsonLd.videoUrl) {
    const resolvedVid = await normalizeMuxUrl(jsonLd.videoUrl);
    const { ext, isVideo } = inferExt(resolvedVid, '');
    if (isVideo) {
      return {
        kind: 'video',
        mediaUrl: resolvedVid,
        posterUrl: jsonLd.posterUrl || (ogImage && !isLikelyJunkImageUrl(ogImage) ? ogImage : null),
        title: cleanTitle(ogTitle || jsonLd.title || '', `${sourceSite} video`),
        notes: ogDesc || jsonLd.description || '',
        sourceUrl: finalUrl,
        sourceSite,
        ext,
        width: ogW,
        height: ogH,
      };
    }
  }

  // 2. OpenGraph / Twitter direct video (skipping HTML iframe embed players)
  if (ogVideo && !isLikelyEmbedHtmlUrl(ogVideo)) {
    const resolvedVid = await normalizeMuxUrl(ogVideo);
    let { ext, isVideo } = inferExt(resolvedVid, '');
    if (!isVideo && isSafePublicHttpUrl(resolvedVid)) {
      try {
        const { res: check } = await safeFetch(resolvedVid, {
          method: 'HEAD',
          headers: { 'User-Agent': BROWSER_UA },
          signal: AbortSignal.timeout(5000),
        });
        await check.body?.cancel().catch(() => {});
        const ctHead = (check.headers.get('content-type') || '').toLowerCase();
        if (ctHead.startsWith('video/')) {
          ({ ext, isVideo } = inferExt(resolvedVid, ctHead));
        }
      } catch {
        // not a direct video stream
      }
    }
    if (isVideo) {
      return {
        kind: 'video',
        mediaUrl: resolvedVid,
        posterUrl: ogImage && !isLikelyJunkImageUrl(ogImage) ? ogImage : jsonLd.posterUrl,
        title: cleanTitle(ogTitle || jsonLd.title || '', `${sourceSite} video`),
        notes: ogDesc || jsonLd.description || '',
        sourceUrl: finalUrl,
        sourceSite,
        ext,
        width: ogW,
        height: ogH,
      };
    }
  }

  // 3. Inline HTML5 <video> / <source> tag
  const inlineVid = extractInlineVideo(html, finalUrl);
  if (inlineVid) {
    const resolvedVid = await normalizeMuxUrl(inlineVid.videoUrl);
    const { ext } = inferExt(resolvedVid, 'video/mp4');
    return {
      kind: 'video',
      mediaUrl: resolvedVid,
      posterUrl:
        inlineVid.posterUrl ||
        jsonLd.posterUrl ||
        (ogImage && !isLikelyJunkImageUrl(ogImage) ? ogImage : null),
      title: cleanTitle(ogTitle || jsonLd.title || '', `${sourceSite} video`),
      notes: ogDesc || jsonLd.description || '',
      sourceUrl: finalUrl,
      sourceSite,
      ext,
      width: ogW,
      height: ogH,
    };
  }

  // 4. OpenGraph / Twitter / link[rel=image_src] / JSON-LD image
  const bestMetaImage =
    (ogImage && !isLikelyJunkImageUrl(ogImage) ? ogImage : null) || jsonLd.imageUrl || ogImage;
  if (bestMetaImage) {
    const { ext } = inferExt(bestMetaImage, 'image/jpeg');
    return {
      kind: 'image',
      mediaUrl: bestMetaImage,
      posterUrl: null,
      title: cleanTitle(ogTitle || jsonLd.title || '', `${sourceSite} image`),
      notes: ogDesc || jsonLd.description || '',
      sourceUrl: finalUrl,
      sourceSite,
      ext,
      width: ogW,
      height: ogH,
    };
  }

  // 5. Direct video URL embedded in page scripts/hydration JSON (when no meta/video tag existed)
  const embeddedVids = extractUrls(html, '', ['.mp4', '.webm', '.mov']);
  if (embeddedVids[0]) {
    const { ext } = inferExt(embeddedVids[0], 'video/mp4');
    return {
      kind: 'video',
      mediaUrl: embeddedVids[0],
      posterUrl: null,
      title: cleanTitle(ogTitle || jsonLd.title || '', `${sourceSite} video`),
      notes: ogDesc || jsonLd.description || '',
      sourceUrl: finalUrl,
      sourceSite,
      ext,
      width: null,
      height: null,
    };
  }

  // 6. Largest / hero content <img> fallback (for sites with no OpenGraph tags at all)
  const heroImg = extractHeroImageFallback(html, finalUrl);
  if (heroImg) {
    const { ext } = inferExt(heroImg, 'image/jpeg');
    return {
      kind: 'image',
      mediaUrl: heroImg,
      posterUrl: null,
      title: cleanTitle(ogTitle || jsonLd.title || '', `${sourceSite} image`),
      notes: ogDesc || jsonLd.description || '',
      sourceUrl: finalUrl,
      sourceSite,
      ext,
      width: null,
      height: null,
    };
  }

  throw new Error(`No image or video found at ${sourceSite}`);
}

function kestrelUrlResolverPlugin(): Plugin {
  return {
    name: 'kestrel-url-resolver',
    configureServer(server) {
      server.middlewares.use('/api/resolve-url', async (req, res) => {
        try {
          const parsed = new URL(req.url || '', 'http://localhost');
          const target = parsed.searchParams.get('url') || '';
          const data = await resolveRemoteMedia(target);
          if (!isSafePublicHttpUrl(data.mediaUrl)) {
            throw new Error('Resolved media URL is not a safe public HTTP(S) URL');
          }
          if (data.posterUrl && !isSafePublicHttpUrl(data.posterUrl)) {
            data.posterUrl = null;
          }
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(data));
        } catch (err) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Failed to resolve URL' }));
        }
      });

      server.middlewares.use('/api/media-proxy', async (req, res) => {
        try {
          const parsed = new URL(req.url || '', 'http://localhost');
          const target = parsed.searchParams.get('url') || '';
          const referer = parsed.searchParams.get('referer') || '';
          if (!isSafePublicHttpUrl(target)) {
            res.statusCode = 400;
            res.end('Invalid URL');
            return;
          }
          const headers: Record<string, string> = { 'User-Agent': BROWSER_UA };
          if (referer && isSafePublicHttpUrl(referer)) headers['Referer'] = referer;
          if (req.headers.range) headers['Range'] = String(req.headers.range);

          const { res: upstream } = await safeFetch(
            target,
            {
              headers,
              signal: AbortSignal.timeout(20000),
            },
            MAX_REDIRECT_HOPS
          );

          const contentLength = Number(upstream.headers.get('content-length') || '0');
          if (Number.isFinite(contentLength) && contentLength > MAX_PROXY_BYTES) {
            await upstream.body?.cancel().catch(() => {});
            res.statusCode = 413;
            res.end('Media exceeds size limit');
            return;
          }

          const chunks: Uint8Array[] = [];
          let totalBytes = 0;
          if (upstream.body) {
            const reader = upstream.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                totalBytes += value.byteLength;
                if (totalBytes > MAX_PROXY_BYTES) {
                  await reader.cancel().catch(() => {});
                  res.statusCode = 413;
                  res.end('Media exceeds size limit');
                  return;
                }
                chunks.push(value);
              }
            }
          }

          const buf = Buffer.concat(chunks, totalBytes);
          res.statusCode = upstream.status;
          const passthrough = ['content-type', 'content-range', 'accept-ranges', 'cache-control'];
          for (const h of passthrough) {
            const v = upstream.headers.get(h);
            if (v) res.setHeader(h, v);
          }
          const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
          if (isAllowedLocalOrigin(origin)) {
            res.setHeader('Access-Control-Allow-Origin', origin!);
            res.setHeader('Vary', 'Origin');
          }
          res.setHeader('content-length', String(buf.byteLength));
          res.end(buf);
        } catch {
          res.statusCode = 502;
          res.end('Media fetch failed');
        }
      });
    },
  };
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  return 'application/octet-stream';
}

function createSeedAssetsMiddleware() {
  return (req: { url?: string }, res: { statusCode: number; setHeader: (k: string, v: string) => void; end: (chunk?: unknown) => void }, next: () => void) => {
    const reqPath = (req.url || '').split('?')[0];
    if (!reqPath.startsWith('/seed-assets/')) {
      next();
      return;
    }
    const relName = reqPath.slice('/seed-assets/'.length);
    let decoded = relName;
    try {
      decoded = decodeURIComponent(relName);
    } catch {
      res.statusCode = 400;
      res.end('Bad request');
      return;
    }
    const resolved = path.resolve(SEED_ASSETS_SRC, decoded);
    if (!resolved.startsWith(SEED_ASSETS_SRC + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', getMimeType(resolved));
    res.setHeader('Cache-Control', 'public, max-age=3600');
    fs.createReadStream(resolved).pipe(res as unknown as NodeJS.WritableStream);
  };
}

function kestrelSeedAssetsPlugin(): Plugin {
  let outDir = path.resolve(__dirname, 'dist');
  return {
    name: 'kestrel-seed-assets',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use(createSeedAssetsMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createSeedAssetsMiddleware());
    },
    closeBundle() {
      if (!fs.existsSync(SEED_ASSETS_SRC)) return;
      const destDir = path.join(outDir, 'seed-assets');
      fs.mkdirSync(destDir, { recursive: true });
      for (const entry of fs.readdirSync(SEED_ASSETS_SRC, { withFileTypes: true })) {
        if (entry.isFile()) {
          fs.copyFileSync(path.join(SEED_ASSETS_SRC, entry.name), path.join(destDir, entry.name));
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), kestrelUrlResolverPlugin(), kestrelSeedAssetsPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: 'ws',
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});
