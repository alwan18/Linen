import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const host = process.env.TAURI_DEV_HOST;
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function isSafePublicHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase();
    if (
      h === 'localhost' ||
      h === '0.0.0.0' ||
      h === '::1' ||
      h.endsWith('.local') ||
      /^127\./.test(h) ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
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
    .replace(/&ndash;/g, '-');
}

function extractMeta(html: string, key: string): string | null {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>`,
    'i'
  );
  const tag = html.match(re)?.[0];
  if (!tag) return null;
  const content = tag.match(/content=["']([^"']+)["']/i)?.[1];
  return content ? decodeHtml(content.trim()) : null;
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
  if (path.endsWith('.mp4') || ct.includes('video/mp4')) return { ext: 'MP4', isVideo: true };
  if (path.endsWith('.webm') || ct.includes('video/webm')) return { ext: 'WEBM', isVideo: true };
  if (path.endsWith('.mov') || ct.includes('video/quicktime')) return { ext: 'MOV', isVideo: true };
  if (path.endsWith('.png') || ct.includes('image/png')) return { ext: 'PNG', isVideo: false };
  if (path.endsWith('.webp') || ct.includes('image/webp')) return { ext: 'WEBP', isVideo: false };
  if (path.endsWith('.gif') || ct.includes('image/gif')) return { ext: 'GIF', isVideo: false };
  if (path.endsWith('.svg') || ct.includes('image/svg')) return { ext: 'SVG', isVideo: false };
  return { ext: 'JPG', isVideo: false };
}

function detectSite(url: string): string {
  const lower = url.toLowerCase();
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
    .replace(/\s*\|\s*Designeer$/i, '')
    .replace(/\s*[—-]\s*Recent$/i, '')
    .replace(/\s*[|-]\s*Savee$/i, '')
    .replace(/\s*(\||on)\s*Pinterest$/i, '')
    .trim();
  return cleaned ? cleaned.slice(0, 90) : fallback;
}

async function resolveRemoteMedia(rawUrl: string) {
  if (!isSafePublicHttpUrl(rawUrl)) {
    throw new Error('Only public http(s) URLs are supported');
  }

  // 1. Direct media check via HEAD
  try {
    const headRes = await fetch(rawUrl, {
      method: 'HEAD',
      redirect: 'follow',
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(8000),
    });
    const ct = headRes.headers.get('content-type') || '';
    if (ct.startsWith('image/') || ct.startsWith('video/')) {
      const finalUrl = headRes.url || rawUrl;
      const { ext, isVideo } = inferExt(finalUrl, ct);
      const sourceSite = detectSite(finalUrl);
      const stem =
        decodeURIComponent(finalUrl.split('?')[0].split('/').pop() || '')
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

  const pageRes = await fetch(rawUrl, {
    redirect: 'follow',
    headers: {
      'User-Agent': BROWSER_UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(12000),
  });
  const finalUrl = pageRes.url || rawUrl;
  const ct = (pageRes.headers.get('content-type') || '').toLowerCase();
  if (ct.startsWith('image/') || ct.startsWith('video/')) {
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

  const html = (await pageRes.text()).slice(0, 600_000);
  const lowerUrl = finalUrl.toLowerCase();
  const sourceSite = detectSite(finalUrl);
  const ogTitle = extractMeta(html, 'og:title') || extractMeta(html, 'twitter:title') || '';
  const ogDesc = extractMeta(html, 'og:description') || extractMeta(html, 'twitter:description') || '';
  const ogImage = extractMeta(html, 'og:image') || extractMeta(html, 'twitter:image');
  const ogVideo =
    extractMeta(html, 'og:video:secure_url') ||
    extractMeta(html, 'og:video:url') ||
    extractMeta(html, 'og:video') ||
    extractMeta(html, 'twitter:player:stream');
  const ogW = Number(extractMeta(html, 'og:image:width')) || null;
  const ogH = Number(extractMeta(html, 'og:image:height')) || null;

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

  // Pinterest (pinterest.com / pin.it)
  if (lowerUrl.includes('pinterest.')) {
    const vids = extractUrls(html, 'pinimg.com', ['.mp4']);
    const bestVid = vids.find((v) => /720p|1080p/.test(v)) || vids[0];
    if (bestVid) {
      return {
        kind: 'video',
        mediaUrl: bestVid,
        posterUrl: ogImage,
        title: cleanTitle(ogTitle, 'Pinterest video'),
        notes: ogDesc,
        sourceUrl: finalUrl,
        sourceSite,
        ext: 'MP4',
        width: ogW,
        height: ogH,
      };
    }
    if (ogImage) {
      const hiRes = ogImage.replace(/\/(236x|474x|564x|736x)\//, '/originals/');
      let chosen = ogImage;
      if (hiRes !== ogImage) {
        try {
          const check = await fetch(hiRes, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
          if (check.ok) chosen = hiRes;
        } catch {
          // keep ogImage
        }
      }
      const { ext } = inferExt(chosen, 'image/jpeg');
      return {
        kind: 'image',
        mediaUrl: chosen,
        posterUrl: null,
        title: cleanTitle(ogTitle, 'Pinterest pin'),
        notes: ogDesc,
        sourceUrl: finalUrl,
        sourceSite,
        ext,
        width: ogW,
        height: ogH,
      };
    }
  }

  // Generic OpenGraph fallback
  if (ogVideo) {
    const { ext, isVideo } = inferExt(ogVideo, 'video/mp4');
    if (isVideo) {
      return {
        kind: 'video',
        mediaUrl: ogVideo,
        posterUrl: ogImage,
        title: cleanTitle(ogTitle, `${sourceSite} video`),
        notes: ogDesc,
        sourceUrl: finalUrl,
        sourceSite,
        ext,
        width: ogW,
        height: ogH,
      };
    }
  }
  if (ogImage) {
    const { ext } = inferExt(ogImage, 'image/jpeg');
    return {
      kind: 'image',
      mediaUrl: ogImage,
      posterUrl: null,
      title: cleanTitle(ogTitle, `${sourceSite} image`),
      notes: ogDesc,
      sourceUrl: finalUrl,
      sourceSite,
      ext,
      width: ogW,
      height: ogH,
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

          const upstream = await fetch(target, {
            redirect: 'follow',
            headers,
            signal: AbortSignal.timeout(20000),
          });
          res.statusCode = upstream.status;
          const passthrough = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control'];
          for (const h of passthrough) {
            const v = upstream.headers.get(h);
            if (v) res.setHeader(h, v);
          }
          res.setHeader('Access-Control-Allow-Origin', '*');
          const buf = Buffer.from(await upstream.arrayBuffer());
          res.end(buf);
        } catch {
          res.statusCode = 502;
          res.end('Media fetch failed');
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), kestrelUrlResolverPlugin()],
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
