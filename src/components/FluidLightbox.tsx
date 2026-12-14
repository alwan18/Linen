import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PhIcon } from '../icons';
import { prefersReducedMotion, project, rubberband, SpringValue } from '../physics';
import { resolveAssetSrc } from '../api/vault';
import { getTagPastelClass } from '../utils/color';
import { useModalFocusTrap } from '../utils/focusTrap';
import { AssetMedia } from './AssetMedia';
import { CollectionPicker } from './CollectionPicker';
import { CosmosHeart } from './CosmosHeart';
import type { Asset, Collection } from '../types';

interface FluidLightboxProps {
  asset: Asset;
  assets: Asset[];
  collections: Collection[];
  isGoogleDrive: boolean;
  sourceRect: DOMRect | null;
  onClose: () => void;
  onSelectAsset: (id: string) => void;
  onStep: (delta: number) => void;
  onToggleBookmark: () => void;
  onMoveFolder: (folder: string) => void;
  onRestore?: () => void;
  onDeletePermanently?: () => void;
  onAddTag: (tag: string) => void;
  onRemoveTag: (tag: string) => void;
  onFilterByTag: (tag: string) => void;
  onCopyHex: (hex: string) => void;
  onCopyFile: (asset: Asset) => void;
  onOpenAsset: (asset: Asset) => void;
  onDimensionsDetected?: (assetId: string, w: number, h: number, durationSec?: number) => void;
  onParentDepth: (progress: number) => void;
}

export function FluidLightbox({
  asset,
  assets,
  collections,
  isGoogleDrive,
  onClose,
  onSelectAsset,
  onStep,
  onToggleBookmark,
  onMoveFolder,
  onRestore,
  onDeletePermanently,
  onAddTag,
  onRemoveTag,
  onFilterByTag,
  onCopyHex,
  onCopyFile,
  onOpenAsset,
  onDimensionsDetected,
  onParentDepth,
}: FluidLightboxProps) {
  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [activeSwatch, setActiveSwatch] = useState(asset.colors[0] || '#FFFFFF');

  const sheetRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);
  const exitRafRef = useRef<number | null>(null);
  useModalFocusTrap(sheetRef, true);
  const parentDepthSpring = useRef(new SpringValue(0));
  const sheetYSpring = useRef(new SpringValue(0));
  const dragState = useRef<{
    dragging: boolean;
    locked: boolean;
    pointerId: number | null;
    startY: number;
    grabOffsetY: number;
    samples: Array<{ y: number; t: number }>;
  }>({ dragging: false, locked: false, pointerId: null, startY: 0, grabOffsetY: 0, samples: [] });

  useEffect(() => {
    setActiveSwatch(asset.colors[0] || '#FFFFFF');
  }, [asset.id, asset.colors]);

  const idx = Math.max(0, assets.findIndex((a) => a.id === asset.id));

  // Sliding 7-thumbnail window centered on the currently viewed asset
  const thumbs = useMemo(() => {
    const windowSize = 7;
    if (assets.length <= windowSize) return assets;
    const half = Math.floor(windowSize / 2);
    const start = Math.max(0, Math.min(idx - half, assets.length - windowSize));
    return assets.slice(start, start + windowSize);
  }, [assets, idx]);

  const src = resolveAssetSrc(asset);

  // Entrance spring (no flying shadow clone on first load)
  useEffect(() => {
    const sheet = sheetRef.current;
    parentDepthSpring.current.animateTo(1, {
      dampingRatio: 1.0,
      response: 0.34,
      onUpdate: onParentDepth,
    });

    if (sheet) {
      sheetYSpring.current.setImmediate(16);
      sheetYSpring.current.animateTo(0, {
        dampingRatio: 1.0,
        response: 0.30,
        onUpdate: (y) => {
          const s = 1 - Math.max(0, y) * 0.0005;
          sheet.style.transform = `translateY(${y.toFixed(2)}px) scale(${s.toFixed(4)})`;
        },
      });
    }
    return () => {
      parentDepthSpring.current.stop();
      sheetYSpring.current.stop();
      if (exitRafRef.current !== null) cancelAnimationFrame(exitRafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dismissWithMomentum = (releaseVelocityY = 0) => {
    if (closingRef.current) return;
    closingRef.current = true;
    parentDepthSpring.current.stop();
    sheetYSpring.current.stop();

    const sheet = sheetRef.current;
    const scrim = scrimRef.current;
    if (!sheet || prefersReducedMotion()) {
      onParentDepth(0);
      onClose();
      return;
    }

    const startY = sheetYSpring.current.value;
    const extraTravel = releaseVelocityY > 120 ? Math.min(96, 36 + releaseVelocityY * 0.045) : 22;
    const endY = startY + extraTravel;
    const startScale = Math.max(0.92, 1 - Math.max(0, startY) * 0.00045);
    const endScale = Math.max(0.94, startScale - 0.024);
    const startScrimOpacity = scrim ? parseFloat(scrim.style.opacity || '1') || 1 : 1;
    const startDepth = parentDepthSpring.current.value;
    const duration = releaseVelocityY > 250 ? 150 : 180;
    const t0 = performance.now();

    const tick = (now: number) => {
      const raw = Math.min(1, (now - t0) / duration);
      // Cubic ease-out: immediate response, zero asymptotic tail
      const ease = 1 - Math.pow(1 - raw, 3);
      const y = startY + (endY - startY) * ease;
      const s = startScale + (endScale - startScale) * ease;
      const op = 1 - ease;

      sheet.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
      sheet.style.opacity = op.toFixed(3);
      if (scrim) scrim.style.opacity = (startScrimOpacity * op).toFixed(3);
      onParentDepth(startDepth * op);

      if (raw < 1) {
        exitRafRef.current = requestAnimationFrame(tick);
      } else {
        exitRafRef.current = null;
        onParentDepth(0);
        onClose();
      }
    };

    exitRafRef.current = requestAnimationFrame(tick);
  };

  // Smooth coordinated close on Escape / Space
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissWithMomentum(0);
      } else if (e.key === ' ' && !target?.closest('button, [role="option"]')) {
        e.preventDefault();
        dismissWithMomentum(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragState.current.dragging) return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    sheetYSpring.current.stop();
    dragState.current = {
      dragging: true,
      locked: false,
      pointerId: e.pointerId,
      startY: e.clientY,
      grabOffsetY: sheetYSpring.current.value,
      samples: [{ y: e.clientY, t: performance.now() }],
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragState.current;
    if (!st.dragging || st.pointerId !== e.pointerId || !sheetRef.current) return;
    const rawDelta = e.clientY - st.startY;
    if (!st.locked) {
      if (Math.abs(rawDelta) < 8) return;
      st.locked = true;
      st.startY = e.clientY;
      st.samples = [{ y: e.clientY, t: performance.now() }];
      return;
    }
    const dy = e.clientY - st.startY + st.grabOffsetY;
    const clampedY = dy < 0 ? rubberband(dy, 280, 0.55) : dy;
    sheetYSpring.current.value = clampedY;
    const scale = Math.max(0.92, 1 - Math.max(0, clampedY) * 0.00045);
    sheetRef.current.style.transform = `translate3d(0, ${clampedY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    const depth = Math.max(0, Math.min(1, 1 - Math.max(0, clampedY) / 360));
    parentDepthSpring.current.value = depth;
    onParentDepth(depth);
    if (scrimRef.current) {
      scrimRef.current.style.opacity = Math.max(0.35, depth).toFixed(3);
    }

    st.samples.push({ y: e.clientY, t: performance.now() });
    if (st.samples.length > 5) st.samples.shift();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragState.current;
    if (!st.dragging || st.pointerId !== e.pointerId) return;
    const wasLocked = st.locked;
    st.dragging = false;
    st.locked = false;
    st.pointerId = null;
    if (!wasLocked) return;

    const { samples } = st;
    let vy = 0;
    if (samples.length >= 2) {
      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = (last.t - first.t) / 1000;
      if (dt > 0.004) vy = (last.y - first.y) / dt;
    }

    const projectedY = sheetYSpring.current.value + project(vy, 0.996);
    const quickFlick = vy > 480 && sheetYSpring.current.value > 24;
    if (projectedY > 140 || quickFlick) {
      dismissWithMomentum(Math.max(420, vy));
    } else if (sheetRef.current) {
      const sheet = sheetRef.current;
      const scrim = scrimRef.current;
      parentDepthSpring.current.animateTo(1, {
        dampingRatio: 1.0,
        response: 0.30,
        onUpdate: (d) => {
          onParentDepth(d);
          if (scrim) scrim.style.opacity = Math.max(0.35, d).toFixed(3);
        },
      });
      sheetYSpring.current.animateTo(0, {
        dampingRatio: 0.84,
        response: 0.32,
        velocity: vy,
        onUpdate: (y) => {
          const s = 1 - Math.max(0, y) * 0.00045;
          sheet.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
        },
      });
    }
  };

  const commitTag = () => {
    const clean = tagDraft.trim().replace(/^#+/, '');
    if (clean) onAddTag(clean);
    setTagDraft('');
    setAddingTag(false);
  };

  return (
    <div className="lightbox-layer" role="dialog" aria-modal="true" aria-label={asset.title}>
      <div className="lightbox-scrim" ref={scrimRef} onClick={() => dismissWithMomentum(0)} />
      <div className="lb-fluid-sheet" ref={sheetRef} tabIndex={-1}>
        {/* Left Editorial Inspector Drawer */}
        <div className="lb-drawer">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="lb-top-row">
              <button
                className="lb-circle-btn pressable"
                onClick={() => dismissWithMomentum(0)}
                title="Close (Esc / Space)"
                aria-label="Close Lightbox"
              >
                <PhIcon name="x" size={13} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="roll-slot">
                <div key={asset.id} className="lb-meta-title roll-text-in">
                  {asset.title}
                </div>
              </div>
              <div className="lb-meta-notes">{asset.notes || asset.filename}</div>
            </div>

            <div className="lb-card-group lb-palette-card">
              <div className="swatch-dots">
                {asset.colors.map((hex) => (
                  <button
                    key={hex}
                    className={`swatch-dot pressable ${hex === activeSwatch ? 'is-active' : ''}`}
                    style={{ background: hex }}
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
                className="hex-copy-pill pressable"
                onClick={() => onCopyHex(activeSwatch)}
                title={`Copy ${activeSwatch}`}
                aria-label={`Copy hex ${activeSwatch}`}
              >
                <span>{activeSwatch}</span>
                <PhIcon name="copy" size={10} />
              </button>
            </div>

            <div className="lb-card-group lb-specs-card">
              <div className="spec-row lb-spec-row">
                <span className="spec-key">Bookmark</span>
                <button
                  type="button"
                  className={`bookmark-toggle-pill pressable ${asset.bookmarked ? 'is-bookmarked' : ''}`}
                  onClick={onToggleBookmark}
                  aria-pressed={asset.bookmarked}
                  aria-label={asset.bookmarked ? 'Remove from Bookmarks' : 'Save to Bookmarks'}
                >
                  <CosmosHeart liked={asset.bookmarked} size={14} />
                  <span>{asset.bookmarked ? 'Saved' : 'Save'}</span>
                </button>
              </div>
              <div className="spec-row lb-spec-row lb-spec-row-sep">
                <span className="spec-key">Collection</span>
                <CollectionPicker
                  value={asset.folder || ''}
                  collections={collections}
                  onChange={(folder) => onMoveFolder(folder)}
                  ariaLabel="Move to collection"
                />
              </div>
              <div className="spec-row lb-spec-row lb-spec-row-sep">
                <span className="spec-key">Dimensions</span>
                <span className="spec-val spec-val-strong">{asset.dimensions}</span>
              </div>
              <div className="spec-row lb-spec-row lb-spec-row-sep">
                <span className="spec-key">Size &amp; Format</span>
                <span className="spec-val spec-val-strong">{asset.size} · {asset.assetType}</span>
              </div>
              <div className="spec-row lb-spec-row lb-spec-row-sep">
                <span className="spec-key">Storage</span>
                <span className="spec-val spec-val-strong">
                  <PhIcon name="cloud-check" size={12} /> {isGoogleDrive ? 'Google Drive' : 'Local Vault'}
                </span>
              </div>
              {/^https?:\/\//i.test(asset.url) && (
                <div className="spec-row lb-spec-row lb-spec-row-sep">
                  <span className="spec-key">Source</span>
                  <a
                    href={asset.url}
                    target="_blank"
                    rel="noreferrer"
                    className="source-link-val"
                    title={asset.url}
                  >
                    <span>{asset.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}</span>
                    <PhIcon name="arrow-up-right" size={10} />
                  </a>
                </div>
              )}
            </div>

            <div className="tags-wrap">
              {asset.tags.map((t) => (
                <span key={t} className={`tag-chip ${getTagPastelClass(t)}`}>
                  <button
                    className="tag-label-btn"
                    onClick={() => {
                      onParentDepth(0);
                      onFilterByTag(t);
                    }}
                    title={`Filter gallery by #${t}`}
                  >
                    {t}
                  </button>
                  <button className="tag-remove-btn" onClick={() => onRemoveTag(t)} aria-label={`Remove tag ${t}`}>
                    <PhIcon name="x" size={9} />
                  </button>
                </span>
              ))}
              {addingTag ? (
                <input
                  type="text"
                  className="tag-inline-input"
                  value={tagDraft}
                  autoFocus
                  placeholder="New tag..."
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ',') {
                      e.preventDefault();
                      commitTag();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setAddingTag(false);
                      setTagDraft('');
                    }
                  }}
                  onBlur={commitTag}
                />
              ) : (
                <button
                  className="tag-add-btn pressable"
                  onClick={() => setAddingTag(true)}
                  title="Add custom tag"
                  aria-label="Add tag"
                >
                  <PhIcon name="plus" size={11} />
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {asset.trashed ? (
              <>
                <button
                  className="cta-btn cta-danger-subtle pressable"
                  onClick={onDeletePermanently}
                >
                  <PhIcon name="trash" size={13} />
                  <span>Delete Permanently</span>
                </button>
                <button
                  className="cta-btn cta-primary pressable"
                  onClick={onRestore}
                >
                  <PhIcon name="arrow-counter-clockwise" size={13} />
                  <span>Restore</span>
                </button>
              </>
            ) : (
              <>
                <button
                  className="cta-btn cta-secondary pressable"
                  onClick={() => onCopyFile(asset)}
                >
                  <PhIcon name="copy" size={13} />
                  <span>Copy File</span>
                </button>
                <button
                  className="cta-btn cta-primary pressable"
                  onClick={() => onOpenAsset(asset)}
                >
                  <PhIcon name="arrow-square-out" size={13} />
                  <span>Open</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Right Preview Stage */}
        <div
          className="lb-stage"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <div className="lb-stage-header">
            <div className="lb-stage-pill">
              <span className="lb-stage-index">{idx + 1} / {assets.length}</span>
              <span className="lb-pill-sep" />
              <span>{asset.assetType} · {asset.dimensions}</span>
            </div>
            <div className="lb-nav-group lb-nav-center">
              <button className="capsule-btn pressable" onClick={() => onStep(-1)} title="Previous (←)" aria-label="Previous asset">
                <PhIcon name="caret-left" size={12} />
              </button>
              <button className="capsule-btn pressable" onClick={() => onStep(1)} title="Next (→)" aria-label="Next asset">
                <PhIcon name="caret-right" size={12} />
              </button>
            </div>
            <button
              className="lb-circle-btn pressable"
              onClick={onToggleBookmark}
              title={asset.bookmarked ? 'Remove Bookmark' : 'Bookmark'}
              aria-label="Toggle bookmark"
              aria-pressed={asset.bookmarked}
            >
              <CosmosHeart liked={asset.bookmarked} size={17} />
            </button>
          </div>

          <div className="lb-hero-frame" ref={heroRef}>
            <AssetMedia
              key={asset.id}
              src={src}
              poster={asset.posterUrl}
              alt={asset.title}
              filename={asset.filename}
              assetType={asset.assetType}
              mode="lightbox"
              onDimensionsDetected={(w, h, dur) => onDimensionsDetected?.(asset.id, w, h, dur)}
            />
          </div>

          <div className="lb-dock">
            <div className="lb-thumbs">
              {thumbs.map((t) => (
                <button
                  key={t.id}
                  className={`lb-thumb ${t.id === asset.id ? 'is-active' : ''}`}
                  onClick={() => onSelectAsset(t.id)}
                  title={t.title}
                >
                  <AssetMedia
                    src={resolveAssetSrc(t)}
                    poster={t.posterUrl}
                    alt={t.title}
                    assetType={t.assetType}
                    mode="thumb"
                  />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
