import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PhIcon } from '../icons';
import { resolveAssetPoster, resolveAssetSrc } from '../api/vault';
import { AssetMedia } from './AssetMedia';
import type { Asset, Collection } from '../types';

export interface CardCollectionMenuAnchor {
  asset: Asset;
  anchorRect: DOMRect;
  triggerEl?: HTMLElement | null;
  isBatch?: boolean;
}

interface CardCollectionMenuProps {
  menu: CardCollectionMenuAnchor | null;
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
  enterY: number;
}

interface FollowPillState {
  y: number;
  h: number;
  visible: boolean;
  ready: boolean;
}

export function CardCollectionMenu({
  menu,
  collections,
  assets,
  onSelectCollection,
  onCreateCollectionAndAssign,
  onClose,
}: CardCollectionMenuProps) {
  const [retained, setRetained] = useState<CardCollectionMenuAnchor | null>(menu);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [scrollFade, setScrollFade] = useState({ top: false, bottom: false });
  const [follow, setFollow] = useState<FollowPillState>({
    y: 4,
    h: 52,
    visible: false,
    ready: false,
  });

  const menuRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const createInputRef = useRef<HTMLInputElement>(null);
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
      setQuery('');
      setCreating(false);
      setNewName('');
      setFollow({ y: 4, h: 52, visible: false, ready: false });
      const raf = requestAnimationFrame(() => setIsOpen(true));
      return () => cancelAnimationFrame(raf);
    }
    cancelFollowRaf();
    setIsOpen(false);
    const timer = window.setTimeout(() => setRetained(null), 160);
    return () => window.clearTimeout(timer);
  }, [menu]);

  const activeMenu = menu || retained;
  const anchorRect = activeMenu?.anchorRect ?? null;

  const asset = useMemo(() => {
    if (!activeMenu) return null;
    const live = assets.find((a) => a.id === activeMenu.asset.id);
    if (!live) return activeMenu.asset;
    return activeMenu.isBatch ? { ...live, folder: activeMenu.asset.folder } : live;
  }, [assets, activeMenu]);

  const coords = useMemo<MenuCoords | null>(() => {
    if (!anchorRect) return null;
    const pad = 12;
    const gap = 8;
    const width = 312;
    const estHeight = 412;
    const left = Math.max(pad, Math.min(anchorRect.left, window.innerWidth - width - pad));
    const triggerCenterX = Math.max(24, Math.min(width - 24, anchorRect.left + anchorRect.width / 2 - left));
    const spaceBelow = window.innerHeight - anchorRect.bottom - pad - gap;
    const spaceAbove = anchorRect.top - pad - gap;
    const openAbove = spaceBelow < 240 && spaceAbove > spaceBelow;

    if (openAbove) {
      return {
        left,
        bottom: window.innerHeight - anchorRect.top + gap,
        origin: `${triggerCenterX.toFixed(1)}px calc(100% + ${gap}px)`,
        enterY: 6,
      };
    }
    const clampedTop = Math.min(anchorRect.bottom + gap, Math.max(pad, window.innerHeight - estHeight - pad));
    return {
      left,
      top: clampedTop,
      origin: `${triggerCenterX.toFixed(1)}px -${gap}px`,
      enterY: -6,
    };
  }, [anchorRect]);

  useEffect(() => {
    if (!creating) return;
    const raf = requestAnimationFrame(() => createInputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [creating]);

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
        if (creating) {
          setCreating(false);
          setNewName('');
        } else {
          onCloseRef.current();
        }
      }
    };
    const onScroll = (e: Event) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      onCloseRef.current();
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [creating, menu]);

  const liveAssets = useMemo(() => assets.filter((a) => !a.trashed), [assets]);

  const collectionRows = useMemo(() => {
    const ordered: Array<{
      id: string;
      name: string;
      folderValue: string;
      subtitle: string;
      thumb: Asset | null;
      icon: string;
    }> = [];

    const roots = collections
      .filter((c) => !c.parent)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    for (const root of roots) {
      const children = collections
        .filter((c) => c.parent === root.name)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const childNames = new Set(children.map((c) => c.name));
      const rootItems = liveAssets.filter(
        (a) => a.folder === root.name || childNames.has(a.folder) || a.collectionGroup === root.name
      );
      ordered.push({
        id: root.id,
        name: root.name,
        folderValue: root.name,
        subtitle: `${rootItems.length} ${rootItems.length === 1 ? 'element' : 'elements'}`,
        thumb: rootItems[0] || null,
        icon: root.icon || 'folder',
      });
      for (const child of children) {
        const childItems = liveAssets.filter((a) => a.folder === child.name);
        ordered.push({
          id: child.id,
          name: child.name,
          folderValue: child.name,
          subtitle: `${childItems.length} ${childItems.length === 1 ? 'element' : 'elements'} · ${root.name}`,
          thumb: childItems[0] || null,
          icon: child.icon || 'folder',
        });
      }
    }

    const q = query.trim().toLowerCase();
    if (!q) return ordered;
    return ordered.filter(
      (row) => row.name.toLowerCase().includes(q) || row.subtitle.toLowerCase().includes(q)
    );
  }, [collections, liveAssets, query]);

  const updateScrollFade = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const top = el.scrollTop > 4;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 4;
    setScrollFade((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  useLayoutEffect(() => {
    updateScrollFade();
  }, [collectionRows.length, isOpen, updateScrollFade]);

  const handleRowEnter = (el: HTMLElement) => {
    const y = el.offsetTop;
    const h = el.offsetHeight;
    if (!follow.visible) {
      cancelFollowRaf();
      setFollow({ y, h, visible: true, ready: false });
      followRafRef.current = requestAnimationFrame(() => {
        followRafRef.current = null;
        setFollow((cur) => (cur.visible ? { ...cur, ready: true } : cur));
      });
    } else {
      setFollow({ y, h, visible: true, ready: true });
    }
  };

  const commitCreate = async () => {
    const clean = newName.trim();
    if (!clean || !asset) {
      setCreating(false);
      setNewName('');
      return;
    }
    await onCreateCollectionAndAssign(asset, clean);
    onClose();
  };

  if (!activeMenu || !asset || !coords) return null;

  return createPortal(
    <div
      ref={menuRef}
      className={`cosmos-col-dialog ${isOpen ? 'is-open' : 'is-closing'}`}
      role="dialog"
      aria-label={`Save ${asset.title} to collection`}
      aria-hidden={!isOpen}
      style={
        {
          left: coords.left,
          top: coords.top,
          bottom: coords.bottom,
          transformOrigin: coords.origin,
          '--ss-enter-y': `${coords.enterY}px`,
        } as React.CSSProperties
      }
    >
      {/* Top Search Bar (Cosmos style) */}
      <div className="cosmos-col-search" role="group">
        <PhIcon name="magnifying-glass" size={16} className="cosmos-col-search-icon" />
        <input
          ref={searchRef}
          type="text"
          className="cosmos-col-search-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            cancelFollowRaf();
            setFollow((prev) => ({ ...prev, visible: false, ready: false }));
          }}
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

      {/* Scrollable Thumbnail Collection List with Stageshow Follow Highlight + Scroll Edge Fades */}
      <div
        ref={listRef}
        className={`cosmos-col-list ${scrollFade.top ? 'has-top-fade' : ''} ${scrollFade.bottom ? 'has-bottom-fade' : ''}`}
        role="listbox"
        aria-label="Collections"
        onScroll={updateScrollFade}
        onMouseLeave={() => {
          cancelFollowRaf();
          setFollow((prev) => ({ ...prev, visible: false, ready: false }));
        }}
      >
        <div
          className={`col-hover-follow ${follow.visible ? 'is-visible' : ''} ${follow.ready ? 'is-ready' : ''}`}
          aria-hidden="true"
          style={{
            height: follow.h,
            transform: `translate3d(0, ${follow.y}px, 0)`,
          }}
        />

        {collectionRows.length === 0 ? (
          <div className="cosmos-col-empty">
            {query.trim() ? (
              <>No collections match &ldquo;{query}&rdquo;</>
            ) : (
              'No collections yet'
            )}
          </div>
        ) : (
          collectionRows.map((row, idx) => {
            const isSelected = !activeMenu?.isBatch && (asset.folder || '') === row.folderValue;
            return (
              <button
                key={row.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`cosmos-col-row ${isSelected ? 'is-selected' : ''}`}
                style={{ '--row-i': Math.min(idx, 6) } as React.CSSProperties}
                onMouseEnter={(e) => handleRowEnter(e.currentTarget)}
                onFocus={(e) => handleRowEnter(e.currentTarget)}
                onClick={() => {
                  const nextFolder = isSelected && row.folderValue !== '' ? '' : row.folderValue;
                  onSelectCollection(asset, nextFolder);
                }}
              >
                <span className="cosmos-col-thumb">
                  {row.thumb ? (
                    <AssetMedia
                      src={resolveAssetSrc(row.thumb)}
                      poster={resolveAssetPoster(row.thumb)}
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
