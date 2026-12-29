import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PhIcon } from '../icons';
import { resolveAssetSrc, vaultApi } from '../api/vault';
import { isVideoType } from './AssetMedia';
import type { Asset } from '../types';

export interface CardMenuAnchor {
  asset: Asset;
  anchorRect: DOMRect;
  triggerEl?: HTMLElement | null;
}

interface CardActionMenuProps {
  menu: CardMenuAnchor | null;
  onClose: () => void;
  onCopyFile: (asset: Asset) => void;
  onDownload: (asset: Asset) => void;
  onInspect: (asset: Asset) => void;
  onMoveToTrash: (asset: Asset) => void;
  onRestore: (asset: Asset) => void;
  onDeletePermanently: (asset: Asset) => void;
}

interface MenuPos {
  left: number;
  top?: number;
  bottom?: number;
  origin: string;
  enterY: number;
}

interface FollowPillState {
  y: number;
  h: number;
  visible: boolean;
  danger: boolean;
  ready: boolean;
}

export function CardActionMenu({
  menu,
  onClose,
  onCopyFile,
  onDownload,
  onInspect,
  onMoveToTrash,
  onRestore,
  onDeletePermanently,
}: CardActionMenuProps) {
  const [retained, setRetained] = useState<CardMenuAnchor | null>(menu);
  const [isOpen, setIsOpen] = useState(false);
  const [follow, setFollow] = useState<FollowPillState>({
    y: 4,
    h: 44,
    visible: false,
    danger: false,
    ready: false,
  });
  const menuRef = useRef<HTMLDivElement>(null);
  const followRafRef = useRef<number | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const cancelFollowRaf = () => {
    if (followRafRef.current !== null) {
      cancelAnimationFrame(followRafRef.current);
      followRafRef.current = null;
    }
  };

  useEffect(() => () => cancelFollowRaf(), []);

  useEffect(() => {
    if (menu) {
      cancelFollowRaf();
      setRetained(menu);
      setFollow((prev) => ({ ...prev, visible: false, ready: false }));
      const raf = requestAnimationFrame(() => setIsOpen(true));
      return () => cancelAnimationFrame(raf);
    }
    cancelFollowRaf();
    setIsOpen(false);
    const timer = window.setTimeout(() => setRetained(null), 160);
    return () => window.clearTimeout(timer);
  }, [menu]);

  const activeMenu = menu || retained;
  const asset = activeMenu?.asset ?? null;
  const anchorRect = activeMenu?.anchorRect ?? null;
  const hasHttpSource = asset ? /^https?:\/\//i.test(asset.url) : false;

  const pos = useMemo<MenuPos | null>(() => {
    if (!anchorRect || !asset) return null;
    const menuW = 248;
    const estH = asset.trashed ? 248 : hasHttpSource ? 300 : 256;
    const pad = 12;
    const gap = 8;

    const left = Math.max(
      pad,
      Math.min(anchorRect.right - menuW, window.innerWidth - menuW - pad)
    );
    const spaceAbove = anchorRect.top - pad - gap;
    const spaceBelow = window.innerHeight - anchorRect.bottom - pad - gap;
    const openAbove = spaceAbove >= estH || spaceAbove > spaceBelow;

    if (openAbove) {
      return {
        left,
        bottom: window.innerHeight - anchorRect.top + gap,
        origin: 'bottom right',
        enterY: 6,
      };
    }
    return {
      left,
      top: anchorRect.bottom + gap,
      origin: 'top right',
      enterY: -6,
    };
  }, [anchorRect, asset, hasHttpSource]);

  useEffect(() => {
    if (!menu) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menu.triggerEl && target && menu.triggerEl.contains(target)) {
        return;
      }
      if (menuRef.current && target && !menuRef.current.contains(target)) {
        onCloseRef.current();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    const onScroll = () => onCloseRef.current();

    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [menu]);

  if (!activeMenu || !asset || !pos) return null;

  const handleRowEnter = (el: HTMLElement, danger = false) => {
    const y = el.offsetTop;
    const h = el.offsetHeight;
    if (!follow.visible) {
      cancelFollowRaf();
      setFollow({ y, h, visible: true, danger, ready: false });
      followRafRef.current = requestAnimationFrame(() => {
        followRafRef.current = null;
        setFollow((cur) => (cur.visible ? { ...cur, ready: true } : cur));
      });
    } else {
      setFollow({ y, h, visible: true, danger, ready: true });
    }
  };

  return createPortal(
    <div
      ref={menuRef}
      className={`card-action-menu ${isOpen ? 'is-open' : ''}`}
      role="menu"
      aria-label={`Actions for ${asset.title}`}
      aria-hidden={!isOpen}
      onMouseLeave={() => {
        cancelFollowRaf();
        setFollow((prev) => ({ ...prev, visible: false, ready: false }));
      }}
      style={
        {
          left: pos.left,
          top: pos.top,
          bottom: pos.bottom,
          transformOrigin: pos.origin,
          '--ss-enter-y': `${pos.enterY}px`,
        } as React.CSSProperties
      }
    >
      <div
        className={`menu-hover-follow ${follow.visible ? 'is-visible' : ''} ${follow.ready ? 'is-ready' : ''} ${follow.danger ? 'is-danger' : ''}`}
        aria-hidden="true"
        style={{
          height: follow.h,
          transform: `translate3d(0, ${follow.y}px, 0)`,
        }}
      />

      <button
        type="button"
        className="card-action-row"
        role="menuitem"
        style={{ '--row-i': 0 } as React.CSSProperties}
        onMouseEnter={(e) => handleRowEnter(e.currentTarget)}
        onFocus={(e) => handleRowEnter(e.currentTarget)}
        onClick={() => {
          onClose();
          onDownload(asset);
        }}
      >
        <span>Download</span>
        <PhIcon name="download-simple" size={17} />
      </button>

      <button
        type="button"
        className="card-action-row"
        role="menuitem"
        style={{ '--row-i': 1 } as React.CSSProperties}
        onMouseEnter={(e) => handleRowEnter(e.currentTarget)}
        onFocus={(e) => handleRowEnter(e.currentTarget)}
        onClick={() => {
          onClose();
          onCopyFile(asset);
        }}
      >
        <span>Copy {isVideoType(asset.assetType, resolveAssetSrc(asset)) ? 'video' : 'image'}</span>
        <PhIcon name="copy" size={17} />
      </button>

      <button
        type="button"
        className="card-action-row"
        role="menuitem"
        style={{ '--row-i': 2 } as React.CSSProperties}
        onMouseEnter={(e) => handleRowEnter(e.currentTarget)}
        onFocus={(e) => handleRowEnter(e.currentTarget)}
        onClick={() => {
          onClose();
          onInspect(asset);
        }}
      >
        <span>Inspect details</span>
        <PhIcon name="sliders-horizontal" size={17} />
      </button>

      {hasHttpSource && (
        <a
          href={asset.url}
          target="_blank"
          rel="noreferrer"
          className="card-action-row"
          role="menuitem"
          style={{ '--row-i': 3 } as React.CSSProperties}
          onMouseEnter={(e) => handleRowEnter(e.currentTarget)}
          onFocus={(e) => handleRowEnter(e.currentTarget)}
          onClick={(e) => {
            e.preventDefault();
            onClose();
            vaultApi.openExternalUrl(asset.url).catch(() => {});
          }}
        >
          <span>Source</span>
          <PhIcon name="arrow-up-right" size={17} />
        </a>
      )}

      <div className="card-action-divider" />

      {asset.trashed ? (
        <>
          <button
            type="button"
            className="card-action-row"
            role="menuitem"
            style={{ '--row-i': 4 } as React.CSSProperties}
            onMouseEnter={(e) => handleRowEnter(e.currentTarget)}
            onFocus={(e) => handleRowEnter(e.currentTarget)}
            onClick={() => {
              onClose();
              onRestore(asset);
            }}
          >
            <span>Restore</span>
            <PhIcon name="arrow-counter-clockwise" size={17} />
          </button>
          <button
            type="button"
            className="card-action-row is-danger"
            role="menuitem"
            style={{ '--row-i': 5 } as React.CSSProperties}
            onMouseEnter={(e) => handleRowEnter(e.currentTarget, true)}
            onFocus={(e) => handleRowEnter(e.currentTarget, true)}
            onClick={() => {
              onClose();
              onDeletePermanently(asset);
            }}
          >
            <span>Delete permanently</span>
            <PhIcon name="trash" size={17} />
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            className="card-action-row"
            role="menuitem"
            style={{ '--row-i': 4 } as React.CSSProperties}
            onMouseEnter={(e) => handleRowEnter(e.currentTarget)}
            onFocus={(e) => handleRowEnter(e.currentTarget)}
            onClick={() => {
              onClose();
              onMoveToTrash(asset);
            }}
          >
            <span>Move to Trash</span>
            <PhIcon name="folder-dashed" size={17} />
          </button>
          <button
            type="button"
            className="card-action-row is-danger"
            role="menuitem"
            style={{ '--row-i': 5 } as React.CSSProperties}
            onMouseEnter={(e) => handleRowEnter(e.currentTarget, true)}
            onFocus={(e) => handleRowEnter(e.currentTarget, true)}
            onClick={() => {
              onClose();
              onDeletePermanently(asset);
            }}
          >
            <span>Delete</span>
            <PhIcon name="trash" size={17} />
          </button>
        </>
      )}
    </div>,
    document.body
  );
}

export function triggerAssetDownload(asset: Asset): void {
  const src = resolveAssetSrc(asset);
  if (!src) return;
  const a = document.createElement('a');
  a.href = src;
  a.download = asset.filename || `${asset.title}.${asset.assetType.toLowerCase()}`;
  a.rel = 'noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
