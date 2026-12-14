import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PhIcon } from '../icons';
import { resolveAssetSrc } from '../api/vault';
import { AssetMedia } from './AssetMedia';
import type { Asset, Collection } from '../types';

export interface CardCollectionMenuAnchor {
  asset: Asset;
  anchorRect: DOMRect;
  triggerEl?: HTMLElement | null;
}

interface CardCollectionMenuProps {
  menu: CardCollectionMenuAnchor;
  collections: Collection[];
  assets: Asset[];
  onSelectCollection: (asset: Asset, folder: string) => void;
  onCreateCollectionAndAssign: (asset: Asset, name: string) => Promise<void> | void;
  onClose: () => void;
}

interface MenuCoords {
  left: number;
  top?: number;
  bottom?: number;
  origin: string;
}

export function CardCollectionMenu({
  menu,
  collections,
  assets,
  onSelectCollection,
  onCreateCollectionAndAssign,
  onClose,
}: CardCollectionMenuProps) {
  const { anchorRect } = menu;
  const asset = useMemo(
    () => assets.find((a) => a.id === menu.asset.id) || menu.asset,
    [assets, menu.asset]
  );
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const createInputRef = useRef<HTMLInputElement>(null);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  useLayoutEffect(() => {
    const pad = 12;
    const gap = 8;
    const width = 312;
    const estHeight = 420;
    const left = Math.max(pad, Math.min(anchorRect.left, window.innerWidth - width - pad));
    const triggerCenterX = Math.max(24, Math.min(width - 24, anchorRect.left + anchorRect.width / 2 - left));
    const spaceBelow = window.innerHeight - anchorRect.bottom - pad - gap;
    const spaceAbove = anchorRect.top - pad - gap;
    const openAbove = spaceBelow < 240 && spaceAbove > spaceBelow;

    if (openAbove) {
      setCoords({
        left,
        bottom: window.innerHeight - anchorRect.top + gap,
        origin: `${triggerCenterX.toFixed(1)}px calc(100% + ${gap}px)`,
      });
    } else {
      const clampedTop = Math.min(anchorRect.bottom + gap, Math.max(pad, window.innerHeight - estHeight - pad));
      setCoords({
        left,
        top: clampedTop,
        origin: `${triggerCenterX.toFixed(1)}px -${gap}px`,
      });
    }
  }, [anchorRect]);

  useEffect(() => {
    if (creating) {
      requestAnimationFrame(() => createInputRef.current?.focus());
    }
  }, [creating]);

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
        if (creating) {
          setCreating(false);
          setNewName('');
        } else {
          onClose();
        }
      }
    };
    const onScroll = (e: Event) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [creating, menu.triggerEl, onClose]);

  const liveAssets = useMemo(() => assets.filter((a) => !a.trashed), [assets]);

  const collectionRows = useMemo(() => {
    const uncatItems = liveAssets.filter((a) => !a.folder);
    const ordered: Array<{
      id: string;
      name: string;
      folderValue: string;
      subtitle: string;
      thumb: Asset | null;
      isRound?: boolean;
      icon: string;
    }> = [];

    const roots = collections.filter((c) => !c.parent).sort((a, b) => a.sortOrder - b.sortOrder);
    for (const root of roots) {
      const rootItems = liveAssets.filter(
        (a) => a.folder === root.name || a.collectionGroup === root.name
      );
      ordered.push({
        id: root.id,
        name: root.name,
        folderValue: root.name,
        subtitle: `${rootItems.length} ${rootItems.length === 1 ? 'element' : 'elements'}`,
        thumb: rootItems[0] || null,
        icon: root.icon,
      });

      const kids = collections
        .filter((c) => c.parent === root.name)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      for (const kid of kids) {
        const kidItems = liveAssets.filter((a) => a.folder === kid.name);
        ordered.push({
          id: kid.id,
          name: kid.name,
          folderValue: kid.name,
          subtitle: `${kidItems.length} ${kidItems.length === 1 ? 'element' : 'elements'} · ${root.name}`,
          thumb: kidItems[0] || null,
          icon: kid.icon,
        });
      }
    }

    ordered.push({
      id: '__uncategorized__',
      name: 'Uncategorized',
      folderValue: '',
      subtitle: `${uncatItems.length} ${uncatItems.length === 1 ? 'element' : 'elements'}`,
      thumb: uncatItems[0] || null,
      icon: 'folder-dashed',
    });

    const q = query.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter(
      (r) => r.name.toLowerCase().includes(q) || r.subtitle.toLowerCase().includes(q)
    );
  }, [collections, liveAssets, query]);

  const commitCreate = async () => {
    const clean = newName.trim();
    if (!clean) {
      setCreating(false);
      setNewName('');
      return;
    }
    await onCreateCollectionAndAssign(asset, clean);
    onClose();
  };

  if (!coords) return null;

  return createPortal(
    <div
      ref={menuRef}
      className="cosmos-col-dialog"
      role="dialog"
      aria-label={`Save ${asset.title} to collection`}
      style={{
        left: coords.left,
        top: coords.top,
        bottom: coords.bottom,
        transformOrigin: coords.origin,
      }}
    >
      {/* Top Search Bar (Cosmos style) */}
      <div className="cosmos-col-search" role="group">
        <PhIcon name="magnifying-glass" size={16} className="cosmos-col-search-icon" />
        <input
          ref={searchRef}
          type="text"
          className="cosmos-col-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search..."
          aria-label="Search collections"
        />
        {query && (
          <button
            type="button"
            className="search-clear pressable"
            onClick={() => {
              setQuery('');
              searchRef.current?.focus();
            }}
            aria-label="Clear collection search"
          >
            <PhIcon name="x-circle-fill" size={14} />
          </button>
        )}
      </div>

      {/* Scrollable Thumbnail Collection List */}
      <div className="cosmos-col-list" role="listbox" aria-label="Collections">
        {collectionRows.length === 0 ? (
          <div className="cosmos-col-empty">No collections match &ldquo;{query}&rdquo;</div>
        ) : (
          collectionRows.map((row) => {
            const isSelected = (asset.folder || '') === row.folderValue;
            return (
              <button
                key={row.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`cosmos-col-row ${isSelected ? 'is-selected' : ''}`}
                onClick={() => {
                  const nextFolder = isSelected && row.folderValue !== '' ? '' : row.folderValue;
                  onSelectCollection(asset, nextFolder);
                }}
              >
                <span className={`cosmos-col-thumb ${row.isRound ? 'is-round' : ''}`}>
                  {row.thumb ? (
                    <AssetMedia
                      src={resolveAssetSrc(row.thumb)}
                      poster={row.thumb.posterUrl}
                      alt={row.name}
                      assetType={row.thumb.assetType}
                      mode="thumb"
                    />
                  ) : (
                    <span className="cosmos-col-thumb-empty">
                      <PhIcon name={row.icon} size={16} />
                    </span>
                  )}
                </span>
                <span className="cosmos-col-meta">
                  <span className="cosmos-col-name">{row.name}</span>
                  <span className="cosmos-col-sub">{row.subtitle}</span>
                </span>
                <span
                  className={`cosmos-col-plus ${isSelected ? 'is-checked' : ''}`}
                  aria-hidden="true"
                >
                  <span className="cosmos-col-icon-layer is-plus">
                    <svg viewBox="0 0 24 24" width={18} height={18} fill="none">
                      <path
                        d="M12 5v14M5 12h14"
                        stroke="currentColor"
                        strokeWidth={2.2}
                        strokeLinecap="round"
                      />
                    </svg>
                  </span>
                  <span className="cosmos-col-icon-layer is-check">
                    <svg viewBox="0 0 11 10" width={15} height={15} fill="none">
                      <path
                        className="cosmos-col-check-path"
                        d="m.605 5.494 3.214 3.077a57 57 0 0 1 5.786-8"
                        stroke="currentColor"
                        strokeWidth={1.7}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pathLength={1}
                      />
                    </svg>
                  </span>
                </span>
              </button>
            );
          })
        )}
      </div>

      {/* Pinned Bottom Create Collection Footer */}
      <div className="cosmos-col-footer">
        {creating ? (
          <div className="cosmos-col-create-form">
            <input
              ref={createInputRef}
              type="text"
              className="cosmos-col-create-input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Collection name..."
              aria-label="New collection name"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitCreate();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setCreating(false);
                  setNewName('');
                }
              }}
            />
            <button
              type="button"
              className="cosmos-col-create-submit pressable"
              onClick={commitCreate}
            >
              Create
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="cosmos-col-row cosmos-col-create-row"
            onClick={() => {
              setNewName(query.trim());
              setCreating(true);
            }}
          >
            <span className="cosmos-col-thumb cosmos-col-create-icon">
              <PhIcon name="plus" size={16} />
            </span>
            <span className="cosmos-col-meta">
              <span className="cosmos-col-name">Create collection</span>
              <span className="cosmos-col-sub">Organize your elements</span>
            </span>
          </button>
        )}
      </div>
    </div>,
    document.body
  );
}
