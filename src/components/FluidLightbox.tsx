import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PhIcon } from '../icons';
import { prefersReducedMotion, SpringValue } from '../physics';
import { resolveAssetSrc } from '../api/vault';
import { colorDistanceHex } from '../utils/color';
import { useModalFocusTrap } from '../utils/focusTrap';
import { AssetMedia } from './AssetMedia';
import { CosmosChevron, CosmosHeart } from './CosmosHeart';
import type { Asset } from '../types';

interface FluidLightboxProps {
  asset: Asset;
  assets: Asset[];
  allAssets: Asset[];
  quickSaveFolder: string;
  isGoogleDrive: boolean;
  infoOpen: boolean;
  isCollectionMenuOpen: boolean;
  isActionMenuOpen: boolean;
  onInfoOpenChange: (open: boolean) => void;
  onClose: () => void;
  onSelectAsset: (id: string) => void;
  onStep: (delta: number) => void;
  onToggleBookmark: () => void;
  onOpenCollectionMenu: (asset: Asset, rect: DOMRect, triggerEl: HTMLElement) => void;
  onQuickSave: (asset: Asset, rect: DOMRect, triggerEl: HTMLElement) => void;
  onOpenActionMenu: (asset: Asset, rect: DOMRect, triggerEl: HTMLElement) => void;
  onRestore?: () => void;
  onDeletePermanently?: () => void;
  onCopyHex: (hex: string) => void;
  onCopyText: (text: string, label: string) => void;
  onCopyFile: (asset: Asset) => void;
  onDownload: (asset: Asset) => void;
  onDimensionsDetected?: (assetId: string, w: number, h: number, durationSec?: number) => void;
  onParentDepth: (progress: number) => void;
}

export function FluidLightbox({
  asset,
  assets,
  allAssets,
  quickSaveFolder,
  isGoogleDrive,
  infoOpen,
  isCollectionMenuOpen,
  isActionMenuOpen,
  onInfoOpenChange,
  onClose,
  onSelectAsset,
  onStep,
  onToggleBookmark,
  onOpenCollectionMenu,
  onQuickSave,
  onOpenActionMenu,
  onRestore,
  onDeletePermanently,
  onCopyHex,
  onCopyText,
  onCopyFile,
  onDownload,
  onDimensionsDetected,
  onParentDepth,
}: FluidLightboxProps) {
  const [activeSwatch, setActiveSwatch] = useState(asset.colors[0] || '#FFFFFF');
  const [drawerTab, setDrawerTab] = useState<'collections' | 'specs'>('collections');

  const sheetRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);
  const exitRafRef = useRef<number | null>(null);
  useModalFocusTrap(sheetRef, true);
  const parentDepthSpring = useRef(new SpringValue(0));

  useEffect(() => {
    setActiveSwatch(asset.colors[0] || '#FFFFFF');
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }, [asset.id, asset.colors]);

  const src = resolveAssetSrc(asset);
  const displayCollection = asset.folder || quickSaveFolder || 'Collection';
  const isSavedToTarget = Boolean(asset.folder) && asset.folder === displayCollection;

  const sourceDomain = useMemo(() => {
    if (!asset.url || !/^https?:\/\//i.test(asset.url)) return null;
    try {
      return new URL(asset.url).hostname.replace(/^www\./i, '');
    } catch {
      return null;
    }
  }, [asset.url]);

  const activeCollectionSummary = useMemo(() => {
    if (!asset.folder) return null;
    const members = allAssets.filter(
      (a) => !a.trashed && (a.folder === asset.folder || a.collectionGroup === asset.folder)
    );
    return {
      name: asset.folder,
      count: members.length,
      thumb: members[0] || asset,
    };
  }, [allAssets, asset]);

  // Related / visually similar items for the Savee/Cosmos discovery strip below the hero
  const similarAssets = useMemo(() => {
    const candidates = allAssets.filter((a) => !a.trashed && a.id !== asset.id);
    const primaryHex = asset.colors[0];
    return [...candidates]
      .sort((a, b) => {
        const aSameCol = asset.folder && a.folder === asset.folder ? -140 : 0;
        const bSameCol = asset.folder && b.folder === asset.folder ? -140 : 0;
        const aDist = primaryHex && a.colors[0] ? colorDistanceHex(primaryHex, a.colors[0]) : 180;
        const bDist = primaryHex && b.colors[0] ? colorDistanceHex(primaryHex, b.colors[0]) : 180;
        return aSameCol + aDist - (bSameCol + bDist);
      })
      .slice(0, 12);
  }, [allAssets, asset]);

  // Smooth synchronized entrance
  useEffect(() => {
    const sheet = sheetRef.current;
    parentDepthSpring.current.animateTo(1, {
      dampingRatio: 1.0,
      response: 0.28,
      onUpdate: onParentDepth,
    });
    if (sheet && !prefersReducedMotion()) {
      sheet.animate(
        [
          { opacity: 0, transform: 'translate3d(0, 12px, 0) scale(0.985)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        ],
        { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }
    return () => {
      parentDepthSpring.current.stop();
      if (exitRafRef.current !== null) cancelAnimationFrame(exitRafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Synchronized, zero-blur-flicker close (180ms)
  const triggerClose = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    parentDepthSpring.current.stop();

    const sheet = sheetRef.current;
    const scrim = scrimRef.current;
    if (prefersReducedMotion() || !sheet) {
      onParentDepth(0);
      onClose();
      return;
    }

    const duration = 175;
    const startTime = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const inv = 1 - ease;

      onParentDepth(inv);
      sheet.style.opacity = inv.toFixed(3);
      sheet.style.transform = `translate3d(0, ${(ease * 12).toFixed(2)}px, 0) scale(${(1 - ease * 0.015).toFixed(4)})`;
      if (scrim) scrim.style.opacity = inv.toFixed(3);

      if (t < 1) {
        exitRafRef.current = requestAnimationFrame(tick);
      } else {
        exitRafRef.current = null;
        onParentDepth(0);
        onClose();
      }
    };
    exitRafRef.current = requestAnimationFrame(tick);
  };

  // Keyboard navigation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA';
      if (e.key === 'Escape') {
        if (isCollectionMenuOpen || isActionMenuOpen) return;
        e.preventDefault();
        triggerClose();
      } else if (!inInput && e.key === ' ') {
        e.preventDefault();
        triggerClose();
      } else if (!inInput && e.key === 'ArrowRight') {
        e.preventDefault();
        onStep(1);
      } else if (!inInput && e.key === 'ArrowLeft') {
        e.preventDefault();
        onStep(-1);
      } else if (!inInput && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        onInfoOpenChange(!infoOpen);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && !inInput) {
        if (!window.getSelection()?.toString()) {
          e.preventDefault();
          onCopyFile(asset);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset, infoOpen, isCollectionMenuOpen, isActionMenuOpen, assets.length]);

  return (
    <div className="lightbox-layer" role="dialog" aria-modal="true" aria-label={asset.title}>
      <div className="lightbox-scrim" ref={scrimRef} onClick={triggerClose} />
      <div className="lb-savee-shell" ref={sheetRef}>
        {/* MAIN FULL-BLEED STAGE COLUMN */}
        <div className="lb-savee-main">
          {/* Scrollable Framed Stage Container + Discovery Grid (Board 20 / 21) */}
          <div className="lb-savee-scroll" ref={scrollRef}>
            <div
              className="lb-savee-stage-card"
              onClick={(e) => {
                if (e.target === e.currentTarget) triggerClose();
              }}
            >
              {/* Minimal Savee + Cosmos Top Bar inside Framed Stage */}
              <header className="lb-savee-topbar">
                <div className="lb-savee-left">
                  <button
                    type="button"
                    className="lb-savee-circle pressable"
                    onClick={triggerClose}
                    title="Back to gallery (Esc)"
                    aria-label="Back to gallery"
                  >
                    <PhIcon name="caret-left" size={16} />
                  </button>
                </div>

                <div className="lb-savee-right">
                  <button
                    type="button"
                    className={`lb-savee-picker-pill ${isCollectionMenuOpen ? 'is-active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenCollectionMenu(
                        asset,
                        e.currentTarget.getBoundingClientRect(),
                        e.currentTarget
                      );
                    }}
                    aria-label={`Choose collection for ${asset.title}`}
                    aria-haspopup="dialog"
                    aria-expanded={isCollectionMenuOpen}
                  >
                    <span className="lb-savee-picker-label">{displayCollection}</span>
                    <CosmosChevron open={isCollectionMenuOpen} size={14} />
                  </button>

                  <button
                    type="button"
                    className={`lb-savee-save-pill pressable ${isSavedToTarget ? 'is-saved' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickSave(asset, e.currentTarget.getBoundingClientRect(), e.currentTarget);
                    }}
                  >
                    {isSavedToTarget ? 'Saved' : 'Save'}
                  </button>

                  <button
                    type="button"
                    className={`lb-savee-circle ${asset.bookmarked ? 'is-bookmarked' : ''}`}
                    onClick={onToggleBookmark}
                    title={asset.bookmarked ? 'Remove Bookmark' : 'Bookmark'}
                    aria-label={asset.bookmarked ? 'Remove Bookmark' : 'Bookmark'}
                    aria-pressed={asset.bookmarked}
                  >
                    <CosmosHeart liked={asset.bookmarked} size={17} />
                  </button>

                  <button
                    type="button"
                    className={`lb-savee-circle ${isActionMenuOpen ? 'is-active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenActionMenu(
                        asset,
                        e.currentTarget.getBoundingClientRect(),
                        e.currentTarget
                      );
                    }}
                    title="More actions"
                    aria-label={`More actions for ${asset.title}`}
                    aria-haspopup="menu"
                    aria-expanded={isActionMenuOpen}
                  >
                    <PhIcon name="dots-three" size={17} />
                  </button>
                </div>
              </header>

              <div
                className="lb-savee-hero-stage"
                onClick={(e) => {
                  if (e.target === e.currentTarget) triggerClose();
                }}
              >
                <div className="lb-savee-hero-frame">
                  <AssetMedia
                    src={src}
                    poster={asset.posterUrl}
                    alt={asset.title}
                    filename={asset.filename}
                    assetType={asset.assetType}
                    mode="lightbox"
                    onDimensionsDetected={(w, h, dur) => onDimensionsDetected?.(asset.id, w, h, dur)}
                  />
                </div>
              </div>
            </div>

            {similarAssets.length > 0 && (
              <section className="lb-savee-similar" aria-label="Similar in your vault">
                <div className="lb-savee-similar-head">
                  <span className="lb-savee-similar-title">Similar in your vault</span>
                </div>
                <div className={`lb-savee-similar-grid ${infoOpen ? 'is-compact' : ''}`}>
                  {similarAssets.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="lb-savee-tile pressable"
                      onClick={() => onSelectAsset(item.id)}
                      aria-label={`View ${item.title}`}
                    >
                      <AssetMedia
                        src={resolveAssetSrc(item)}
                        poster={item.posterUrl}
                        alt={item.title}
                        filename={item.filename}
                        assetType={item.assetType}
                        mode="thumb"
                      />
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>

        {/* SAVEE-STYLE SLIDE-OVER INSPECT DETAILS DRAWER */}
        <aside
          className={`lb-savee-drawer ${infoOpen ? 'is-open' : ''}`}
          aria-label="Asset details"
          aria-hidden={!infoOpen}
        >
          <div className="lb-savee-drawer-inner">
            <div className="lb-savee-drawer-body">
              {/* Top source link + collapse panel icon */}
              <div className="lb-savee-drawer-head">
                {sourceDomain ? (
                  <a
                    href={asset.url}
                    target="_blank"
                    rel="noreferrer"
                    className="lb-savee-source-link"
                  >
                    <span className="lb-savee-source-domain">{sourceDomain}</span>
                    <PhIcon name="arrow-up-right" size={14} />
                  </a>
                ) : (
                  <span className="lb-savee-source-file">{asset.filename}</span>
                )}
                <button
                  type="button"
                  className="lb-savee-drawer-close pressable"
                  onClick={() => onInfoOpenChange(false)}
                  title="Close details (I)"
                  aria-label="Close details"
                >
                  <PhIcon name="panel-right-close" size={16} />
                </button>
              </div>

              {/* Editorial Title + Meta Row */}
              <div className="lb-savee-drawer-titleblock">
                <div className="lb-savee-editorial-title">{asset.title}</div>
                <div className="lb-savee-meta-row">
                  <span className="lb-savee-meta-stamp">{asset.imported}</span>
                  <div className="lb-savee-meta-stats">
                    <span>{asset.assetType}</span>
                    <span>·</span>
                    <span>{asset.dimensions}</span>
                  </div>
                </div>
              </div>

              {/* Overlapping Circular Color Swatches (Savee Signature) */}
              {asset.colors.length > 0 && (
                <div className="lb-savee-palette-row">
                  <div className="lb-savee-circles" role="group" aria-label="Color palette">
                    {asset.colors.slice(0, 5).map((hex, i) => (
                      <button
                        key={hex}
                        type="button"
                        className={`lb-savee-color-dot pressable ${activeSwatch === hex ? 'is-active' : ''}`}
                        style={{ background: hex, zIndex: 10 - i }}
                        onClick={() => {
                          setActiveSwatch(hex);
                          onCopyHex(hex);
                        }}
                        title={`Copy ${hex}`}
                        aria-label={`Copy color ${hex}`}
                      />
                    ))}
                  </div>
                  <button
                    type="button"
                    className="lb-savee-hex-copy pressable"
                    onClick={() => onCopyHex(activeSwatch)}
                  >
                    {activeSwatch}
                  </button>
                </div>
              )}

              {/* Savee "My collections" Picker Trigger */}
              <div className="lb-savee-section">
                <span className="lb-savee-field-label">My collections</span>
                <button
                  type="button"
                  className={`lb-savee-board-select ${isCollectionMenuOpen ? 'is-active' : ''}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenCollectionMenu(
                      asset,
                      e.currentTarget.getBoundingClientRect(),
                      e.currentTarget
                    );
                  }}
                >
                  <span>{asset.folder || 'Add to collection'}</span>
                  <CosmosChevron open={isCollectionMenuOpen} size={15} />
                </button>
              </div>

              {/* Savee Tab Strip: Collections | Specs */}
              <div className="lb-savee-tabs-wrap">
                <div className="lb-savee-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={drawerTab === 'collections'}
                    className={`lb-savee-tab ${drawerTab === 'collections' ? 'is-active' : ''}`}
                    onClick={() => setDrawerTab('collections')}
                  >
                    <span>Collections</span>
                    <span className="lb-savee-tab-count">{activeCollectionSummary ? 1 : 0}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={drawerTab === 'specs'}
                    className={`lb-savee-tab ${drawerTab === 'specs' ? 'is-active' : ''}`}
                    onClick={() => setDrawerTab('specs')}
                  >
                    <span>Details</span>
                  </button>
                </div>

                {drawerTab === 'collections' ? (
                  <div className="lb-savee-tab-panel">
                    {activeCollectionSummary ? (
                      <div className="lb-savee-board-row">
                        <span className="lb-savee-board-thumb">
                          <AssetMedia
                            src={resolveAssetSrc(activeCollectionSummary.thumb)}
                            poster={activeCollectionSummary.thumb.posterUrl}
                            alt={activeCollectionSummary.name}
                            assetType={activeCollectionSummary.thumb.assetType}
                            mode="thumb"
                          />
                        </span>
                        <span className="lb-savee-board-name">{activeCollectionSummary.name}</span>
                        <span className="lb-savee-board-count">{activeCollectionSummary.count}</span>
                      </div>
                    ) : (
                      <div className="lb-savee-board-empty">Not in any collection yet</div>
                    )}
                  </div>
                ) : (
                  <div className="lb-savee-tab-panel">
                    <div className="lb-savee-specs">
                      <div className="lb-savee-spec-row">
                        <span className="lb-savee-spec-k">Dimensions</span>
                        <span className="lb-savee-spec-v">{asset.dimensions}</span>
                      </div>
                      <div className="lb-savee-spec-row">
                        <span className="lb-savee-spec-k">Format</span>
                        <span className="lb-savee-spec-v">{asset.assetType}</span>
                      </div>
                      <div className="lb-savee-spec-row">
                        <span className="lb-savee-spec-k">File Size</span>
                        <span className="lb-savee-spec-v">{asset.size}</span>
                      </div>
                      <div className="lb-savee-spec-row">
                        <span className="lb-savee-spec-k">Vault</span>
                        <span className="lb-savee-spec-v">{isGoogleDrive ? 'Google Drive' : 'Local Vault'}</span>
                      </div>
                      <div className="lb-savee-spec-row">
                        <span className="lb-savee-spec-k">Source</span>
                        {/^https?:\/\//i.test(asset.url) ? (
                          <div className="lb-savee-spec-source">
                            <a
                              href={asset.url}
                              target="_blank"
                              rel="noreferrer"
                              className="lb-savee-spec-link"
                              title={asset.url}
                            >
                              <span>{asset.url.replace(/^https?:\/\/(www\.)?/i, '')}</span>
                              <PhIcon name="arrow-up-right" size={12} />
                            </a>
                            <button
                              type="button"
                              className="lb-savee-spec-copy pressable"
                              onClick={() => onCopyText(asset.url, 'Source link')}
                              title="Copy source URL"
                              aria-label="Copy source URL"
                            >
                              <PhIcon name="copy" size={12} />
                            </button>
                          </div>
                        ) : (
                          <span className="lb-savee-spec-v">Local capture</span>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Actions */}
            <div className="lb-savee-drawer-actions">
              {asset.trashed ? (
                <>
                  {onRestore && (
                    <button type="button" className="cta-btn cta-primary pressable" onClick={onRestore}>
                      <PhIcon name="arrow-counter-clockwise" size={14} />
                      <span>Restore</span>
                    </button>
                  )}
                  {onDeletePermanently && (
                    <button
                      type="button"
                      className="cta-btn cta-danger pressable"
                      onClick={onDeletePermanently}
                    >
                      <PhIcon name="trash" size={14} />
                      <span>Delete</span>
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="cta-btn cta-primary pressable"
                    onClick={() => onCopyFile(asset)}
                  >
                    <PhIcon name="copy" size={14} />
                    <span>Copy</span>
                  </button>
                  <button
                    type="button"
                    className="cta-btn cta-secondary pressable"
                    onClick={() => onDownload(asset)}
                  >
                    <PhIcon name="download-simple" size={14} />
                    <span>Download</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
