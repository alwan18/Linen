import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PhIcon } from '../icons';
import { resolveAssetSrc } from '../api/vault';
import type { Asset } from '../types';

export interface CardMenuAnchor {
  asset: Asset;
  anchorRect: DOMRect;
  triggerEl?: HTMLElement | null;
}

interface CardActionMenuProps {
  menu: CardMenuAnchor;
  onClose: () => void;
  onCopyFile: (asset: Asset) => void;
  onDownload: (asset: Asset) => void;
  onInspect: (asset: Asset) => void;
  onFindSimilarColor: (hex: string) => void;
  onMoveToTrash: (asset: Asset) => void;
  onRestore: (asset: Asset) => void;
  onDeletePermanently: (asset: Asset) => void;
}

interface MenuPos {
  left: number;
  top?: number;
  bottom?: number;
  origin: string;
}

export function CardActionMenu({
  menu,
  onClose,
  onCopyFile,
  onDownload,
  onInspect,
  onFindSimilarColor,
  onMoveToTrash,
  onRestore,
  onDeletePermanently,
}: CardActionMenuProps) {
  const { asset, anchorRect } = menu;
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<MenuPos | null>(null);

  const hasHttpSource = /^https?:\/\//i.test(asset.url);

  useLayoutEffect(() => {
    const menuW = 248;
    const estH = asset.trashed ? 248 : hasHttpSource ? 344 : 300;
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
      setPos({
        left,
        bottom: window.innerHeight - anchorRect.top + gap,
        origin: 'bottom right',
      });
    } else {
      setPos({
        left,
        top: anchorRect.bottom + gap,
        origin: 'top right',
      });
    }
  }, [anchorRect, asset.trashed, hasHttpSource]);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (menu.triggerEl && target && menu.triggerEl.contains(target)) {
        return;
      }
      if (menuRef.current && target && !menuRef.current.contains(target)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onScroll = () => onClose();

    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [menu.triggerEl, onClose]);

  if (!pos) return null;

  const dominantHex = asset.colors[0];

  return createPortal(
    <div
      ref={menuRef}
      className="card-action-menu"
      role="menu"
      aria-label={`Actions for ${asset.title}`}
      style={{
        left: pos.left,
        top: pos.top,
        bottom: pos.bottom,
        transformOrigin: pos.origin,
      }}
    >
      <button
        type="button"
        className="card-action-row"
        role="menuitem"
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
        onClick={() => {
          onClose();
          onCopyFile(asset);
        }}
      >
        <span>Copy {['MP4', 'MOV', 'WEBM'].includes(asset.assetType.toUpperCase()) ? 'video' : 'image'}</span>
        <PhIcon name="copy" size={17} />
      </button>

      <button
        type="button"
        className="card-action-row"
        role="menuitem"
        onClick={() => {
          onClose();
          onInspect(asset);
        }}
      >
        <span>Inspect details</span>
        <PhIcon name="sliders-horizontal" size={17} />
      </button>

      {dominantHex && (
        <button
          type="button"
          className="card-action-row"
          role="menuitem"
          onClick={() => {
            onClose();
            onFindSimilarColor(dominantHex);
          }}
        >
          <span>Similar colors</span>
          <PhIcon name="swatches" size={17} />
        </button>
      )}

      {hasHttpSource && (
        <a
          href={asset.url}
          target="_blank"
          rel="noreferrer"
          className="card-action-row"
          role="menuitem"
          onClick={onClose}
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
  a.remove();
}
