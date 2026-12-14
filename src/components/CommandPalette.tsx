import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PhIcon } from '../icons';
import { resolveAssetSrc } from '../api/vault';
import { useModalFocusTrap } from '../utils/focusTrap';
import { AssetMedia } from './AssetMedia';
import type { Asset } from '../types';

interface CommandPaletteProps {
  assets: Asset[];
  activeFolder: string;
  initialQuery: string;
  onClose: () => void;
  onLaunchAsset: (assetId: string, sourceRect: DOMRect | null) => void;
  onApplyToGallery: (query: string, folder: string | null) => void;
  onCopyFile: (asset: Asset) => void;
}

export function CommandPalette({
  assets,
  activeFolder,
  initialQuery,
  onClose,
  onLaunchAsset,
  onCopyFile,
}: CommandPaletteProps) {
  const [query, setQuery] = useState(initialQuery);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [folderChip, setFolderChip] = useState<string | null>(
    activeFolder === 'All Assets' ? null : activeFolder
  );
  const [highlightIdx, setHighlightIdx] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(stackRef, true);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const scopedAssets = useMemo(() => {
    let list = assets.filter((a) => !a.trashed);

    if (folderChip === 'Bookmarks') list = list.filter((a) => a.bookmarked);
    else if (folderChip === 'Added This Week') {
      const now = Date.now();
      const sevenDays = 7 * 24 * 60 * 60 * 1000;
      list = list.filter((a) => {
        const parsed = Date.parse(a.imported.replace(/\//g, '-').replace(' ', 'T'));
        return Number.isNaN(parsed) ? false : now - parsed <= sevenDays;
      });
    } else if (folderChip === 'Design Files') {
      list = list.filter(
        (a) =>
          a.folder === 'Design Files' ||
          a.collectionGroup === 'Design Files' ||
          a.assetType === 'SVG' ||
          a.assetType === 'MP4' ||
          a.assetType === 'FIG'
      );
    } else if (folderChip && folderChip !== 'All Assets' && folderChip !== 'All Tags') {
      list = list.filter((a) => a.folder === folderChip || a.collectionGroup === folderChip);
    }

    return list;
  }, [assets, folderChip]);

  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    scopedAssets.forEach((a) => {
      a.tags.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
    });
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [scopedAssets]);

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
        if (!window.getSelection()?.toString() && safeHighlight < suggestionCards.length) {
          e.preventDefault();
          onCopyFile(suggestionCards[safeHighlight]);
          return;
        }
      }
      if (totalSelectable > 0) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setHighlightIdx((i) => (i + 1) % totalSelectable);
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setHighlightIdx((i) => (i - 1 + totalSelectable) % totalSelectable);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const hit = suggestionCards[safeHighlight];
          if (hit) {
            const el = document.querySelector(`.cmdk-card[data-card-id="${hit.id}"] .cmdk-card-thumb`);
            onLaunchAsset(hit.id, el ? el.getBoundingClientRect() : null);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [safeHighlight, totalSelectable, suggestionCards, onClose, onCopyFile, onLaunchAsset]);

  const hasFilter = Boolean(query.trim() || selectedTag);

  return (
    <div className="cmdk-layer" role="dialog" aria-modal="true" aria-label="Search Kestrel Vault">
      <div className="cmdk-scrim" onClick={onClose} />
      <div className="cmdk-stack" ref={stackRef} tabIndex={-1}>
        {/* Floating Top Search Pill (Bencho-style) */}
        <div className="cmdk-search-pill">
          <PhIcon name="magnifying-glass" size={16} className="cmdk-search-icon" />
          {folderChip && (
            <button
              type="button"
              className="cmdk-scope-chip pressable"
              onClick={() => {
                setFolderChip(null);
                setHighlightIdx(0);
                inputRef.current?.focus();
              }}
              title="Remove collection scope (Backspace)"
              aria-label={`Remove ${folderChip} scope`}
            >
              <span>{folderChip}</span>
              <PhIcon name="x" size={9} />
            </button>
          )}
          <input
            ref={inputRef}
            type="text"
            className="cmdk-input"
            value={query}
            placeholder="Search assets"
            aria-label="Search assets"
            onChange={(e) => {
              setQuery(e.target.value);
              setHighlightIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && query === '') {
                if (selectedTag) {
                  e.preventDefault();
                  setSelectedTag(null);
                } else if (folderChip) {
                  e.preventDefault();
                  setFolderChip(null);
                }
              }
            }}
          />
          {query && (
            <button
              type="button"
              className="search-clear pressable"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              <PhIcon name="x-circle-fill" size={15} />
            </button>
          )}
        </div>

        {/* Separate Floating Suggestions Panel */}
        <div className="cmdk-panel">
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

          <div className="cmdk-section">
            <span className="overline">{hasFilter ? 'Matches' : 'Suggestions'}</span>
            {suggestionCards.length > 0 ? (
              <div className={`cmdk-cards-rail ${suggestionCards.length > 4 ? 'has-fade' : ''}`}>
                {suggestionCards.map((asset) => (
                  <button
                    key={asset.id}
                    type="button"
                    data-card-id={asset.id}
                    className="cmdk-card"
                    onClick={(e) => {
                      const thumb = e.currentTarget.querySelector('.cmdk-card-thumb');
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
                  className="cta-btn cta-secondary pressable"
                  style={{ flex: 'none', height: 28, padding: '0 12px', fontSize: 11 }}
                  onClick={() => {
                    setQuery('');
                    setSelectedTag(null);
                    setFolderChip(null);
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
    </div>
  );
}
