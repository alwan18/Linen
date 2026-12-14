import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PhIcon } from '../icons';
import { prefersReducedMotion } from '../physics';
import { resolveAssetSrc } from '../api/vault';
import { AssetMedia } from './AssetMedia';
import type { Asset } from '../types';

interface InlineSearchBarProps {
  open: boolean;
  query: string;
  assets: Asset[];
  activeFolder: string;
  recentViewedIds: string[];
  activeColorHex: string | null;
  onOpenChange: (open: boolean) => void;
  onQueryChange: (query: string) => void;
  onLaunchAsset: (assetId: string, sourceRect: DOMRect | null) => void;
  onFilterColor: (hex: string) => void;
  onClearRecentViewed: () => void;
  onCopyFile: (asset: Asset) => void;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return null;
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return null;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function InlineSearchBar({
  open,
  query,
  assets,
  activeFolder,
  recentViewedIds,
  activeColorHex,
  onOpenChange,
  onQueryChange,
  onLaunchAsset,
  onFilterColor,
  onClearRecentViewed,
  onCopyFile,
}: InlineSearchBarProps) {
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const widthAnimRef = useRef<Animation | null>(null);
  const heightAnimRef = useRef<Animation | null>(null);
  const prevOpenRef = useRef(open);
  const prevSizeRef = useRef<{ w: number; h: number } | null>(null);

  // Interruptible Bencho + Cosmos symmetrical pill expansion (starts from live on-screen dimensions)
  useLayoutEffect(() => {
    const root = rootRef.current;
    const bar = barRef.current;
    if (!root || !bar) return;

    const didChange = prevOpenRef.current !== open;
    prevOpenRef.current = open;
    if (!didChange || prefersReducedMotion()) {
      prevSizeRef.current = {
        w: root.getBoundingClientRect().width,
        h: bar.getBoundingClientRect().height,
      };
      return;
    }

    const fromW = prevSizeRef.current?.w ?? (open ? 264 : 588);
    const fromH = prevSizeRef.current?.h ?? (open ? 38 : 50);
    widthAnimRef.current?.cancel();
    heightAnimRef.current?.cancel();

    const toW = root.getBoundingClientRect().width;
    const toH = bar.getBoundingClientRect().height;
    prevSizeRef.current = { w: toW, h: toH };

    if (Math.abs(fromW - toW) > 1) {
      widthAnimRef.current = root.animate(
        [{ width: `${fromW}px` }, { width: `${toW}px` }],
        {
          duration: open ? 360 : 280,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        }
      );
    }
    if (Math.abs(fromH - toH) > 1) {
      heightAnimRef.current = bar.animate(
        [{ height: `${fromH}px` }, { height: `${toH}px` }],
        {
          duration: open ? 240 : 200,
          easing: 'cubic-bezier(0.33, 0.55, 0.2, 1)',
        }
      );
    }
  }, [open]);

  // Capture live presentation size before toggling so rapid interrupts reverse from current frame
  const requestToggle = (nextOpen: boolean) => {
    if (rootRef.current && barRef.current) {
      prevSizeRef.current = {
        w: rootRef.current.getBoundingClientRect().width,
        h: barRef.current.getBoundingClientRect().height,
      };
    }
    onOpenChange(nextOpen);
  };

  // Focus input when opened via ⌘K or click, blur cleanly on close
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      inputRef.current?.blur();
      setSelectedTag(null);
      setHighlightIdx(0);
    }
  }, [open]);

  // Click anywhere outside or press Escape smoothly collapses the inline search
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (rootRef.current && target && !rootRef.current.contains(target)) {
        requestToggle(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        requestToggle(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onOpenChange]);

  const scopedAssets = useMemo(() => {
    let list = assets.filter((a) => !a.trashed);
    if (activeFolder === 'Bookmarks') list = list.filter((a) => a.bookmarked);
    else if (activeFolder === 'Added This Week') {
      const now = Date.now();
      const sevenDays = 7 * 24 * 60 * 60 * 1000;
      list = list.filter((a) => {
        const parsed = Date.parse(a.imported.replace(/\//g, '-').replace(' ', 'T'));
        return Number.isNaN(parsed) ? false : now - parsed <= sevenDays;
      });
    } else if (activeFolder === 'Design Files') {
      list = list.filter(
        (a) =>
          a.folder === 'Design Files' ||
          a.collectionGroup === 'Design Files' ||
          a.assetType === 'SVG' ||
          a.assetType === 'MP4' ||
          a.assetType === 'FIG'
      );
    } else if (
      activeFolder !== 'All Assets' &&
      activeFolder !== 'All Tags' &&
      activeFolder !== 'Trash' &&
      activeFolder !== 'Uncategorized'
    ) {
      list = list.filter((a) => a.folder === activeFolder || a.collectionGroup === activeFolder);
    }
    return list;
  }, [assets, activeFolder]);

  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    scopedAssets.forEach((a) => {
      a.tags.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
    });
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [scopedAssets]);

  const paletteColors = useMemo(() => {
    const picked: Array<{ hex: string; rgb: [number, number, number] }> = [];
    const consider = (raw: string) => {
      const hex = raw.toUpperCase();
      const rgb = hexToRgb(hex);
      if (!rgb) return;
      const tooClose = picked.some((p) => {
        const dr = p.rgb[0] - rgb[0];
        const dg = p.rgb[1] - rgb[1];
        const db = p.rgb[2] - rgb[2];
        return Math.sqrt(dr * dr + dg * dg + db * db) < 30;
      });
      if (!tooClose) picked.push({ hex, rgb });
    };
    for (const a of scopedAssets) {
      if (a.colors[0]) consider(a.colors[0]);
      if (picked.length >= 12) break;
    }
    if (picked.length < 10) {
      for (const a of scopedAssets) {
        if (a.colors[1]) consider(a.colors[1]);
        if (picked.length >= 12) break;
      }
    }
    return picked.map((p) => p.hex);
  }, [scopedAssets]);

  const recentAssets = useMemo(() => {
    const byId = new Map(assets.filter((a) => !a.trashed).map((a) => [a.id, a]));
    return recentViewedIds
      .map((id) => byId.get(id))
      .filter((a): a is Asset => Boolean(a))
      .slice(0, 10);
  }, [assets, recentViewedIds]);

  const matchingAssets = useMemo(() => {
    let list = scopedAssets;
    if (selectedTag) {
      const target = selectedTag.toLowerCase();
      list = list.filter((a) => a.tags.some((t) => t.toLowerCase() === target));
    }
    const q = query.trim().toLowerCase();
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      list = list.filter((a) => {
        const hay = `${a.title} ${a.filename} ${a.notes} ${a.tags.join(' ')} ${a.folder} ${a.tone} ${a.assetType} ${a.colors.join(' ')}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
    }
    return list;
  }, [scopedAssets, selectedTag, query]);

  const suggestionCards = matchingAssets.slice(0, 12);
  const totalSelectable = suggestionCards.length;
  const safeHighlight = totalSelectable > 0 ? highlightIdx % totalSelectable : 0;

  const hasFilter = Boolean(query.trim() || selectedTag);

  return (
    <div
      ref={rootRef}
      className={`inline-search-root ${open ? 'is-open' : ''}`}
      data-open={open ? 'true' : 'false'}
      role="search"
      aria-label="Search Kestrel Vault"
    >
      {/* Top-anchored expanding search pill (never pops up as a centered modal) */}
      <div
        ref={barRef}
        className={`inline-search-bar ${open ? 'is-open' : ''} ${query ? 'has-query' : ''}`}
        onMouseDown={(e) => {
          if (!open) {
            e.preventDefault();
            requestToggle(true);
          }
        }}
      >
        <PhIcon name="magnifying-glass" size={open ? 16 : 15} className="inline-search-icon" />
        <input
          ref={inputRef}
          type="text"
          className="inline-search-input"
          value={query}
          placeholder={open ? 'Search assets, tags, or colors' : 'Search assets'}
          aria-label="Search assets"
          aria-expanded={open}
          onFocus={() => {
            if (!open) requestToggle(true);
          }}
          onChange={(e) => {
            onQueryChange(e.target.value);
            setHighlightIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onOpenChange(false);
              return;
            }
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
              if (!window.getSelection()?.toString() && safeHighlight < suggestionCards.length) {
                e.preventDefault();
                onCopyFile(suggestionCards[safeHighlight]);
                return;
              }
            }
            if (e.key === 'Backspace' && query === '' && selectedTag) {
              e.preventDefault();
              setSelectedTag(null);
              return;
            }
            if (open && totalSelectable > 0) {
              if (e.key === 'ArrowRight' && e.currentTarget.selectionStart === query.length) {
                e.preventDefault();
                setHighlightIdx((i) => (i + 1) % totalSelectable);
                return;
              }
              if (e.key === 'ArrowLeft' && e.currentTarget.selectionStart === 0) {
                e.preventDefault();
                setHighlightIdx((i) => (i - 1 + totalSelectable) % totalSelectable);
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                const hit = suggestionCards[safeHighlight];
                if (hit) {
                  const el = rootRef.current?.querySelector(`.cmdk-card[data-card-id="${hit.id}"] .cmdk-card-thumb`);
                  onOpenChange(false);
                  onLaunchAsset(hit.id, el ? el.getBoundingClientRect() : null);
                }
              }
            }
          }}
        />
        {query ? (
          <button
            type="button"
            className="search-clear pressable"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onQueryChange('');
              setSelectedTag(null);
              if (open) inputRef.current?.focus();
            }}
            aria-label="Clear search"
          >
            <PhIcon name="x-circle-fill" size={14} />
          </button>
        ) : !open ? (
          <span className="search-kbd" aria-hidden="true">
            <PhIcon name="command" size={10} />
            <span>K</span>
          </span>
        ) : null}
      </div>

      {/* Anchored Suggestions Panel unfolding directly beneath the bar (10px gap) */}
      <div
        className={`inline-search-panel ${open ? 'is-open' : ''}`}
        aria-hidden={!open}
      >
        {topTags.length > 0 && (
          <div className="cmdk-section">
            <span className="overline">Tags</span>
            <div className="cmdk-pill-rail">
              {topTags.map(([tag, count]) => {
                const active = selectedTag?.toLowerCase() === tag.toLowerCase();
                return (
                  <button
                    key={tag}
                    type="button"
                    tabIndex={open ? 0 : -1}
                    className={`cmdk-tag-pill pressable ${active ? 'is-active' : ''}`}
                    onClick={() => {
                      setSelectedTag(active ? null : tag);
                      setHighlightIdx(0);
                      inputRef.current?.focus();
                    }}
                  >
                    <span>{tag}</span>
                    <span className="cmdk-tag-count">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {paletteColors.length > 0 && (
          <div className="cmdk-section">
            <span className="overline">Colors</span>
            <div className="cmdk-pill-rail">
              {paletteColors.map((hex) => {
                const active = activeColorHex?.toLowerCase() === hex.toLowerCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    tabIndex={open ? 0 : -1}
                    className={`cmdk-color-pill pressable ${active ? 'is-active' : ''}`}
                    onClick={() => onFilterColor(hex)}
                    aria-label={`Filter by color ${hex}`}
                    aria-pressed={active}
                  >
                    <span className="cmdk-color-swatch" style={{ background: hex }} aria-hidden="true" />
                    <span className="cmdk-color-hex">{hex}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {!hasFilter && recentAssets.length > 0 && (
          <div className="cmdk-section">
            <div className="cmdk-section-head">
              <span className="overline">Recently viewed</span>
              <button
                type="button"
                tabIndex={open ? 0 : -1}
                className="cmdk-clear-btn pressable"
                onClick={onClearRecentViewed}
              >
                Clear
              </button>
            </div>
            <div className={`cmdk-recent-rail ${recentAssets.length > 5 ? 'has-fade' : ''}`}>
              {recentAssets.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  tabIndex={open ? 0 : -1}
                  className="cmdk-recent-card pressable"
                  title={asset.title}
                  aria-label={`Open ${asset.title}`}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    onOpenChange(false);
                    onLaunchAsset(asset.id, rect);
                  }}
                >
                  <AssetMedia
                    src={resolveAssetSrc(asset)}
                    poster={asset.posterUrl}
                    alt={asset.title}
                    filename={asset.filename}
                    assetType={asset.assetType}
                    mode="thumb"
                  />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="cmdk-section">
          <span className="overline">{hasFilter ? 'Matches' : 'Suggestions'}</span>
          {suggestionCards.length > 0 ? (
            <div className={`cmdk-cards-rail ${suggestionCards.length > 4 ? 'has-fade' : ''}`}>
              {suggestionCards.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  tabIndex={open ? 0 : -1}
                  data-card-id={asset.id}
                  className="cmdk-card"
                  onClick={(e) => {
                    const thumb = e.currentTarget.querySelector('.cmdk-card-thumb');
                    onOpenChange(false);
                    onLaunchAsset(asset.id, thumb ? thumb.getBoundingClientRect() : null);
                  }}
                >
                  <div className="cmdk-card-thumb">
                    <AssetMedia
                      src={resolveAssetSrc(asset)}
                      poster={asset.posterUrl}
                      alt={asset.title}
                      filename={asset.filename}
                      assetType={asset.assetType}
                      mode="thumb"
                    />
                  </div>
                  <span className="cmdk-card-title">{asset.title}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="cmdk-empty">
              <span>No assets match {query ? `"${query}"` : `#${selectedTag}`}</span>
              <button
                type="button"
                tabIndex={open ? 0 : -1}
                className="cta-btn cta-secondary pressable"
                style={{ flex: 'none', height: 28, padding: '0 12px', fontSize: 11 }}
                onClick={() => {
                  onQueryChange('');
                  setSelectedTag(null);
                  inputRef.current?.focus();
                }}
              >
                Reset search
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
