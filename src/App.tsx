import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { isTauriRuntime, resolveAssetSrc, vaultApi } from './api/vault';
import { AddUrlModal } from './components/AddUrlModal';
import { AssetMedia } from './components/AssetMedia';
import { CardActionMenu, triggerAssetDownload, type CardMenuAnchor } from './components/CardActionMenu';
import { CardCollectionMenu, type CardCollectionMenuAnchor } from './components/CardCollectionMenu';
import { CollectionIconPicker, type IconPickerAnchor } from './components/CollectionIconPicker';
import { CollectionPicker } from './components/CollectionPicker';
import { ConfirmDialog, type ConfirmDialogProps } from './components/ConfirmDialog';
import { CosmosChevron, CosmosHeart } from './components/CosmosHeart';
import { FluidLightbox } from './components/FluidLightbox';
import { InlineSearchBar } from './components/InlineSearchBar';
import { ProfileMenu, type ThemeMode } from './components/ProfileMenu';
import { VaultSheet, type WorkspaceProfile } from './components/VaultSheet';
import { PhIcon } from './icons';
import { prefersReducedMotion } from './physics';
import { bestPaletteDistance, COLOR_MATCH_THRESHOLD, getTagPastelClass } from './utils/color';
import type { Asset, Collection, SyncInfo } from './types';

const NAV_TOP = [
  { id: 'All Assets', icon: 'tray' },
  { id: 'Uncategorized', icon: 'folder-dashed' },
  { id: 'Trash', icon: 'trash' },
] as const;

const SMART_VIEWS = [
  { id: 'Added This Week', icon: 'clock-clockwise' },
  { id: 'Bookmarks', icon: 'heart' },
] as const;

const ASSET_DRAG_MIME = 'application/x-kestrel-assets';
const COLLECTION_DRAG_MIME = 'application/x-kestrel-collection';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface ToastState {
  msg: string;
  icon: string;
  isError?: boolean;
  undo?: () => void;
}

interface UndoEntry {
  label: string;
  run: () => Promise<void> | void;
}

function getAssetAspectRatio(asset: Asset): string {
  const match = asset.dimensions.match(/(\d+)\s*[×xX]\s*(\d+)/);
  if (match) {
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (w > 0 && h > 0) return `${w} / ${h}`;
  }
  return '4 / 3';
}

function getAssetHeightRatio(asset: Asset): number {
  const match = asset.dimensions.match(/(\d+)\s*[×xX]\s*(\d+)/);
  if (match) {
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (w > 0 && h > 0) return h / w;
  }
  return 0.75;
}

function isWithinLastDays(imported: string, days = 7): boolean {
  const isoLike = imported.trim().replace(/\//g, '-').replace(' ', 'T');
  const ts = Date.parse(isoLike);
  if (Number.isNaN(ts)) return false;
  const diff = Date.now() - ts;
  return diff >= -86400_000 && diff <= (days === 7 ? SEVEN_DAYS_MS : days * 86400_000);
}

function isNonCollectionView(folder: string): boolean {
  return (
    folder === 'All Assets' ||
    folder === 'All Tags' ||
    folder === 'Uncategorized' ||
    folder === 'Trash' ||
    folder === 'Bookmarks' ||
    folder === 'Added This Week'
  );
}

function formatDurationSec(sec: number): string {
  const total = Math.max(1, Math.round(sec));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s"'<>]+/gi) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const clean = raw.replace(/[),.;]+$/, '');
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function extractUrlFromHtml(html: string): string | null {
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
  // Prefer explicit <video>/<source> first, then known inspiration element page links
  // (so dragging a Cosmos/Pinterest/Savee video card resolves the video, not its poster <img>)
  const vid = doc.querySelector('video[src], source[src]')?.getAttribute('src');
  if (vid && /^https?:\/\//i.test(vid)) return vid;
  const anchor = doc.querySelector('a[href]')?.getAttribute('href');
  if (
    anchor &&
    /^https?:\/\//i.test(anchor) &&
    /(details\.so\/inspo\/|cosmos\.(so|co)\/e\/|pinterest\.[^/]+\/pin\/|savee\.(com|it)\/i\/|designeer\.xyz\/finds\/|recent\.design\/i\/)/i.test(
      anchor
    )
  ) {
    return anchor;
  }
  const img = doc.querySelector('img[src]')?.getAttribute('src');
  if (img && /^https?:\/\//i.test(img)) return img;
  if (anchor && /^https?:\/\//i.test(anchor)) return anchor;
  } catch {
    // fallback below
  }
  return extractUrlsFromText(html)[0] || null;
}

export default function App() {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [sync, setSync] = useState<SyncInfo>({
    vaultPath: '~/Kestrel Vault',
    isGoogleDrive: false,
    detectedDrivePath: null,
    lastSyncedLabel: '2s ago',
    totalAssets: 0,
  });
  const [profile, setProfile] = useState<WorkspaceProfile>(() => {
    try {
      const raw = localStorage.getItem('kestrel-workspace-profile');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WorkspaceProfile>;
        return {
          workspaceName:
            typeof parsed.workspaceName === 'string' && parsed.workspaceName.trim()
              ? parsed.workspaceName.trim()
              : 'Kestrel Vault',
          avatarDataUrl: typeof parsed.avatarDataUrl === 'string' ? parsed.avatarDataUrl : null,
        };
      }
    } catch {
      // ignore storage errors
    }
    return { workspaceName: 'Kestrel Vault', avatarDataUrl: null };
  });
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('kestrel-theme-mode');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // ignore storage errors
    }
    return 'dark';
  });
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem('kestrel-theme-mode');
      if (saved === 'light') return 'light';
      if (saved === 'system') {
        return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      }
    } catch {
      // ignore
    }
    return 'dark';
  });

  const [activeFolder, setActiveFolder] = useState('All Assets');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [colorFilterHex, setColorFilterHex] = useState<string | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [selectedId, setSelectedId] = useState('ed_01');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectMode, setSelectMode] = useState(false);
  const [batchColTargetIds, setBatchColTargetIds] = useState<string[] | null>(null);
  const [activeSwatchHex, setActiveSwatchHex] = useState('#6DB8DF');
  const [columns, setColumns] = useState(4);
  const GRID_SCALE_STOPS = [0, 4, 8, 16, 24] as const;
  const snapToGridScale = useCallback((v: number): number => {
    let best: number = GRID_SCALE_STOPS[0];
    let bestDist = Math.abs(v - best);
    for (let i = 1; i < GRID_SCALE_STOPS.length; i++) {
      const candidate = GRID_SCALE_STOPS[i];
      const dist = Math.abs(v - candidate);
      if (dist < bestDist) {
        bestDist = dist;
        best = candidate;
      }
    }
    return best;
  }, []);

  const [gridGap, setGridGap] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('kestrel-grid-gap');
      if (raw !== null && raw !== '') {
        const saved = Number(raw);
        if (Number.isFinite(saved)) return snapToGridScale(saved);
      }
    } catch {
      // ignore
    }
    return 16;
  });
  const [cardRadius, setCardRadius] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('kestrel-card-radius');
      if (raw !== null && raw !== '') {
        const saved = Number(raw);
        if (Number.isFinite(saved)) return snapToGridScale(saved);
      }
    } catch {
      // ignore
    }
    return 24;
  });

  const handleSetGridGap = useCallback(
    (next: number) => {
      const snapped = snapToGridScale(next);
      setGridGap(snapped);
      try {
        localStorage.setItem('kestrel-grid-gap', String(snapped));
      } catch {
        // ignore
      }
    },
    [snapToGridScale]
  );

  const handleSetCardRadius = useCallback(
    (next: number) => {
      const snapped = snapToGridScale(next);
      setCardRadius(snapped);
      try {
        localStorage.setItem('kestrel-card-radius', String(snapped));
      } catch {
        // ignore
      }
    },
    [snapToGridScale]
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // Collapsed by default so single-click Lightbox + clean gallery stay primary (toggle with ⌘I)
  const [inspectorCollapsed, setInspectorCollapsed] = useState(true);

  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxInfoOpen, setLightboxInfoOpen] = useState(false);
  const [lightboxSourceRect, setLightboxSourceRect] = useState<DOMRect | null>(null);
  const [recentViewedIds, setRecentViewedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('kestrel-recent-viewed');
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      // ignore storage errors
    }
    return ['ed_01', 'ed_02', 'ed_03', 'ed_04', 'ed_05'];
  });
  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [vaultSheetOpen, setVaultSheetOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addUrlOpen, setAddUrlOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<ConfirmDialogProps | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [batchAddingTag, setBatchAddingTag] = useState(false);
  const [batchTagDraft, setBatchTagDraft] = useState('');

  const [addingRootCollection, setAddingRootCollection] = useState(false);
  const [rootCollectionDraft, setRootCollectionDraft] = useState('');
  const [rootCollectionIcon, setRootCollectionIcon] = useState('folder');
  const [addingSubParent, setAddingSubParent] = useState<string | null>(null);
  const [subCollectionDraft, setSubCollectionDraft] = useState('');
  const [subCollectionIcon, setSubCollectionIcon] = useState('cube');
  const [renamingCollectionId, setRenamingCollectionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [collectionMenu, setCollectionMenu] = useState<{ col: Collection; x: number; y: number; rowRect: DOMRect } | null>(null);
  const [iconPicker, setIconPicker] = useState<IconPickerAnchor | null>(null);
  const iconPickerOpenRef = useRef(false);
  const rootColInputRef = useRef<HTMLInputElement>(null);
  const subColInputRef = useRef<HTMLInputElement>(null);
  const renameColInputRef = useRef<HTMLInputElement>(null);
  const [cardMenu, setCardMenu] = useState<CardMenuAnchor | null>(null);
  const [cardColMenu, setCardColMenu] = useState<CardCollectionMenuAnchor | null>(null);
  const [quickSaveFolder, setQuickSaveFolder] = useState<string>('Architecture');
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [draggedCollectionId, setDraggedCollectionId] = useState<string | null>(null);

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    Inspiration: true,
    'Design Files': false,
  });

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastHoveredRef = useRef(false);
  const toastRemainingRef = useRef(0);
  const toastStartedAtRef = useRef(0);
  const undoStackRef = useRef<UndoEntry[]>([]);

  const windowRef = useRef<HTMLDivElement>(null);
  const sidebarTopRef = useRef<HTMLDivElement>(null);
  const sidebarFollowRef = useRef<HTMLDivElement>(null);
  const sidebarHoverFollowRef = useRef<HTMLDivElement>(null);
  const sidebarHoverVisibleRef = useRef(false);
  const [sidebarScrollFade, setSidebarScrollFade] = useState({ top: false, bottom: false });
  const galleryScrollRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const anchorIdRef = useRef<string | null>(null);

  const inTauri = isTauriRuntime();

  const scheduleToastDismiss = useCallback((durationMs: number) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastRemainingRef.current = durationMs;
    toastStartedAtRef.current = performance.now();
    if (document.hidden) return;
    toastTimerRef.current = window.setTimeout(() => {
      if (!toastHoveredRef.current && !document.hidden) {
        toastRemainingRef.current = 0;
        setToast(null);
      }
    }, durationMs);
  }, []);

  // Sonner invisible polish: pause toast dismiss countdown while tab/window is hidden
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (toastTimerRef.current) {
          window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = null;
          const elapsed = performance.now() - toastStartedAtRef.current;
          toastRemainingRef.current = Math.max(1000, toastRemainingRef.current - elapsed);
        }
      } else if (toastRemainingRef.current > 0 && !toastHoveredRef.current) {
        scheduleToastDismiss(toastRemainingRef.current);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [scheduleToastDismiss]);

  const showToast = useCallback(
    (msg: string, icon = 'check', opts?: { isError?: boolean; undo?: () => void }) => {
      setToast({ msg, icon, isError: opts?.isError, undo: opts?.undo });
      const duration = opts?.undo ? 4200 : opts?.isError ? 3200 : 2200;
      scheduleToastDismiss(duration);
    },
    [scheduleToastDismiss]
  );

  const pushUndo = useCallback((entry: UndoEntry) => {
    undoStackRef.current = [...undoStackRef.current.slice(-19), entry];
  }, []);

  const triggerUndo = useCallback(async () => {
    const entry = undoStackRef.current.pop();
    if (!entry) return;
    try {
      await entry.run();
      showToast(`Undid ${entry.label}`, 'arrow-counter-clockwise');
    } catch {
      showToast(`Could not undo ${entry.label}`, 'x', { isError: true });
    }
  }, [showToast]);

  // Load initial Vault state from Rust SQLite (or browser preview fallback)
  useEffect(() => {
    vaultApi
      .loadState()
      .then((st) => {
        setAssets(st.assets);
        setCollections(st.collections);
        setSync(st.sync);
        const savedMode = (() => {
          try {
            return localStorage.getItem('kestrel-theme-mode');
          } catch {
            return null;
          }
        })();
        if (savedMode === 'system') {
          const sysDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
          setThemeMode('system');
          setTheme(sysDark ? 'dark' : 'light');
        } else {
          const resolved = st.theme === 'light' ? 'light' : 'dark';
          setThemeMode(resolved);
          setTheme(resolved);
        }
        if (st.assets.length > 0) {
          const preferred = st.assets.find((a) => a.id === 'ed_01') || st.assets[0];
          setSelectedId(preferred.id);
          setActiveSwatchHex(preferred.colors[0] || '#6DB8DF');
        }
      })
      .catch(() => {
        showToast('Failed to load Kestrel Vault', 'x', { isError: true });
      });
  }, [showToast]);

  useEffect(() => {
    document.body.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (themeMode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = (matches: boolean) => {
      const next = matches ? 'dark' : 'light';
      setTheme(next);
      vaultApi.setTheme(next).catch(() => {});
    };
    apply(mq.matches);
    const onChange = (e: MediaQueryListEvent) => apply(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [themeMode]);

  // Dismiss sidebar collection context menu on outside click
  useEffect(() => {
    if (!collectionMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.collection-context-menu')) {
        setCollectionMenu(null);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [collectionMenu]);

  // Native macOS Drag-and-Drop import via Tauri v2 Webview events
  useEffect(() => {
    if (!inTauri) return;
    let unlisten: (() => void) | null = null;
    getCurrentWebview()
      .onDragDropEvent(async (event) => {
        if (event.payload.type === 'enter' || event.payload.type === 'over') {
          setDragOver(true);
        } else if (event.payload.type === 'leave') {
          setDragOver(false);
        } else if (event.payload.type === 'drop') {
          setDragOver(false);
          const targetFolder = isNonCollectionView(activeFolder) ? '' : activeFolder;
          try {
            const imported = await vaultApi.importPaths(event.payload.paths, targetFolder);
            if (imported.length > 0) {
              setAssets((prev) => [...imported, ...prev]);
              setSelectedId(imported[0].id);
              setActiveSwatchHex(imported[0].colors[0] || '#6DB8DF');
              const destLabel = targetFolder || 'Uncategorized';
              showToast(
                `Imported ${imported.length} ${imported.length === 1 ? 'asset' : 'assets'} into ${destLabel}`,
                'cloud-check'
              );
            }
          } catch {
            showToast('Failed to import dropped files', 'x', { isError: true });
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [inTauri, activeFolder, showToast]);

  // Unique tag frequency map for All Tags browser
  const tagStats = useMemo(() => {
    const counts = new Map<string, number>();
    assets
      .filter((a) => !a.trashed)
      .forEach((a) => {
        a.tags.forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
      });
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [assets]);

  const filteredAssets = useMemo(() => {
    let list = assets.filter((a) => (activeFolder === 'Trash' ? a.trashed : !a.trashed));
    if (activeFolder === 'Bookmarks') list = list.filter((a) => a.bookmarked);
    else if (activeFolder === 'Added This Week') list = list.filter((a) => isWithinLastDays(a.imported, 7));
    else if (activeFolder === 'Design Files')
      list = list.filter(
        (a) =>
          a.folder === 'Design Files' ||
          a.collectionGroup === 'Design Files' ||
          a.assetType === 'SVG' ||
          a.assetType === 'MP4' ||
          a.assetType === 'FIG'
      );
    else if (activeFolder === 'Figma & Paper')
      list = list.filter((a) => a.assetType === 'FIG' || a.assetType === 'PAPER' || a.folder === 'Figma & Paper' || a.folder === 'Design Files');
    else if (activeFolder === 'Vector SVGs')
      list = list.filter((a) => a.assetType === 'SVG' || a.folder === 'Vector SVGs');
    else if (activeFolder === 'Motion Clips')
      list = list.filter((a) => a.assetType === 'MP4' || a.assetType === 'MOV' || !!a.duration || a.folder === 'Motion Clips');
    else if (activeFolder === 'Uncategorized') list = list.filter((a) => !a.folder || a.tags.length === 0);
    else if (activeFolder !== 'All Assets' && activeFolder !== 'All Tags' && activeFolder !== 'Trash') {
      list = list.filter((a) => a.folder === activeFolder || a.collectionGroup === activeFolder);
    }

    if (activeTagFilter) {
      const targetTag = activeTagFilter.toLowerCase();
      list = list.filter((a) => a.tags.some((t) => t.toLowerCase() === targetTag));
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean);
      list = list.filter((a) => {
        const hay = `${a.title} ${a.filename} ${a.notes} ${a.tags.join(' ')} ${a.folder} ${a.tone} ${a.assetType} ${a.colors.join(' ')}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
    }

    if (colorFilterHex) {
      list = list
        .map((asset) => ({ asset, dist: bestPaletteDistance(asset.colors, colorFilterHex) }))
        .filter((item) => item.dist <= COLOR_MATCH_THRESHOLD)
        .sort((a, b) => a.dist - b.dist)
        .map((item) => item.asset);
    }

    return list;
  }, [assets, activeFolder, activeTagFilter, searchQuery, colorFilterHex]);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === selectedId) || filteredAssets[0] || assets.find((a) => !a.trashed) || assets[0] || null,
    [assets, filteredAssets, selectedId]
  );

  // Clear multi-selection when switching folders
  const selectFolder = useCallback((folder: string) => {
    setActiveFolder(folder);
    setSelectedIds([]);
    setBatchAddingTag(false);
    if (folder !== 'All Tags') {
      setActiveTagFilter(null);
    }
  }, []);

  // Auto-size Inspector notes textarea (zero scrollbar, ResizeObserver-safe across collapse/expand)
  useLayoutEffect(() => {
    const el = notesRef.current;
    if (!el) return;
    if (inspectorCollapsed) {
      el.style.height = '';
      return;
    }
    const resize = () => {
      if (el.clientWidth < 80) return;
      el.style.height = 'auto';
      el.style.height = `${Math.max(36, el.scrollHeight)}px`;
    };
    resize();
    let rafId = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => resize());
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [selectedAsset?.id, selectedAsset?.notes, inspectorCollapsed]);

  // Continuous sliding Follow highlight on Sidebar active row
  const updateSidebarFollow = useCallback((animate: boolean) => {
    const container = sidebarTopRef.current;
    const follow = sidebarFollowRef.current;
    if (!container || !follow) return;
    const activeRow = container.querySelector<HTMLElement>('.nav-row.is-active');
    if (!activeRow) {
      follow.style.opacity = '0';
      return;
    }
    let top = 0;
    let left = 0;
    let node: HTMLElement | null = activeRow;
    while (node && node !== container) {
      top += node.offsetTop;
      left += node.offsetLeft;
      node = node.offsetParent as HTMLElement | null;
    }
    if (!animate) follow.classList.remove('is-ready');
    follow.style.width = `${activeRow.offsetWidth}px`;
    follow.style.height = `${activeRow.offsetHeight}px`;
    follow.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    follow.style.opacity = '1';
    if (!animate) {
      requestAnimationFrame(() => requestAnimationFrame(() => follow.classList.add('is-ready')));
    }
  }, []);

  const updateSidebarScrollFade = useCallback(() => {
    const el = sidebarTopRef.current;
    if (!el) return;
    const top = el.scrollTop > 4;
    const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 4;
    setSidebarScrollFade((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  const prevActiveFolderRef = useRef(activeFolder);

  // Sync active follow pill cleanly: animate when switching active row, track every frame when a tree expands/collapses
  useLayoutEffect(() => {
    const folderChanged = prevActiveFolderRef.current !== activeFolder;
    prevActiveFolderRef.current = activeFolder;

    if (folderChanged) {
      updateSidebarFollow(true);
    }

    let rafId = 0;
    const start = performance.now();
    const track = (now: number) => {
      updateSidebarScrollFade();
      if (!folderChanged || now - start > 230) {
        const container = sidebarTopRef.current;
        const follow = sidebarFollowRef.current;
        if (container && follow) {
          const activeRow = container.querySelector<HTMLElement>('.nav-row.is-active');
          if (activeRow) {
            let top = 0;
            let left = 0;
            let node: HTMLElement | null = activeRow;
            while (node && node !== container) {
              top += node.offsetTop;
              left += node.offsetLeft;
              node = node.offsetParent as HTMLElement | null;
            }
            if (!folderChanged) follow.classList.remove('is-ready');
            follow.style.width = `${activeRow.offsetWidth}px`;
            follow.style.height = `${activeRow.offsetHeight}px`;
            follow.style.transform = `translate3d(${left}px, ${top}px, 0)`;
            follow.style.opacity = '1';
          }
        }
      }
      if (now - start < 300) {
        rafId = requestAnimationFrame(track);
      } else {
        const follow = sidebarFollowRef.current;
        if (follow) follow.classList.add('is-ready');
      }
    };
    rafId = requestAnimationFrame(track);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [activeFolder, collections, expandedGroups, renamingCollectionId, updateSidebarFollow, updateSidebarScrollFade]);

  useEffect(() => {
    const t = window.setTimeout(() => updateSidebarFollow(false), 60);
    const onResize = () => updateSidebarFollow(false);
    window.addEventListener('resize', onResize);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', onResize);
    };
  }, [updateSidebarFollow]);

  useLayoutEffect(() => {
    updateSidebarScrollFade();
  }, [collections, updateSidebarScrollFade]);

  const hideSidebarHoverFollow = useCallback(() => {
    const hover = sidebarHoverFollowRef.current;
    sidebarHoverVisibleRef.current = false;
    if (hover) {
      hover.style.opacity = '0';
      hover.classList.remove('is-ready');
    }
  }, []);

  const handleSidebarHoverMove = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const container = sidebarTopRef.current;
    const hover = sidebarHoverFollowRef.current;
    if (!container || !hover) return;
    const row = (e.target as HTMLElement | null)?.closest<HTMLElement>('.nav-row');
    if (!row || !container.contains(row) || row.classList.contains('is-active')) {
      if (sidebarHoverVisibleRef.current) hideSidebarHoverFollow();
      return;
    }
    let top = 0;
    let left = 0;
    let node: HTMLElement | null = row;
    while (node && node !== container) {
      top += node.offsetTop;
      left += node.offsetLeft;
      node = node.offsetParent as HTMLElement | null;
    }
    const wasVisible = sidebarHoverVisibleRef.current;
    if (!wasVisible) hover.classList.remove('is-ready');
    hover.style.width = `${row.offsetWidth}px`;
    hover.style.height = `${row.offsetHeight}px`;
    hover.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    hover.style.opacity = '1';
    if (!wasVisible) {
      sidebarHoverVisibleRef.current = true;
      requestAnimationFrame(() => {
        if (sidebarHoverVisibleRef.current) hover.classList.add('is-ready');
      });
    }
  }, [hideSidebarHoverFollow]);

  // FLIP masonry reflow helper when changing column density
  const changeColumnsWithFlip = useCallback((nextCols: number) => {
    const clamped = Math.max(2, Math.min(5, nextCols));
    const scroll = galleryScrollRef.current;
    if (!scroll || prefersReducedMotion()) {
      setColumns(clamped);
      return;
    }
    const prevRects = new Map<string, DOMRect>();
    scroll.querySelectorAll<HTMLElement>('.asset-card[data-asset-id]').forEach((el) => {
      prevRects.set(el.dataset.assetId || '', el.getBoundingClientRect());
    });
    setColumns(clamped);
    requestAnimationFrame(() => {
      scroll.querySelectorAll<HTMLElement>('.asset-card[data-asset-id]').forEach((el) => {
        const prev = prevRects.get(el.dataset.assetId || '');
        if (!prev) return;
        const next = el.getBoundingClientRect();
        const dx = prev.left - next.left;
        const dy = prev.top - next.top;
        const sx = prev.width / Math.max(1, next.width);
        const sy = prev.height / Math.max(1, next.height);
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(sx - 1) < 0.01) return;
        el.style.transition = 'none';
        el.style.transformOrigin = 'top left';
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
        el.getBoundingClientRect();
        el.style.transition = 'transform 260ms var(--ease-out-fast)';
        el.style.transform = '';
        window.setTimeout(() => {
          el.style.transition = '';
          el.style.transformOrigin = '';
        }, 290);
      });
    });
  }, []);

  const applyParentDepth = useCallback((progress: number) => {
    const win = windowRef.current;
    if (!win) return;
    if (progress <= 0.001) {
      win.style.transform = '';
      win.style.opacity = '';
    } else {
      win.style.transform = `scale(${(1 - progress * 0.036).toFixed(4)})`;
      win.style.opacity = (1 - progress * 0.34).toFixed(3);
    }
  }, []);

  const handleUpdateProfile = useCallback(
    (next: WorkspaceProfile, toastMessage?: string) => {
      const normalized: WorkspaceProfile = {
        workspaceName: next.workspaceName.trim() || 'Kestrel Vault',
        avatarDataUrl: next.avatarDataUrl || null,
      };
      setProfile(normalized);
      try {
        localStorage.setItem('kestrel-workspace-profile', JSON.stringify(normalized));
      } catch {
        // ignore quota errors
      }
      if (toastMessage) {
        showToast(toastMessage, 'check');
      }
    },
    [showToast]
  );

  const handleSetThemeMode = useCallback((mode: ThemeMode) => {
    setThemeMode(mode);
    try {
      localStorage.setItem('kestrel-theme-mode', mode);
    } catch {
      // ignore storage errors
    }
    const resolved: 'dark' | 'light' =
      mode === 'system'
        ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : mode;
    setTheme(resolved);
    vaultApi.setTheme(resolved).catch(() => {});
  }, []);

  const toggleTheme = useCallback(() => {
    const next: 'dark' | 'light' = theme === 'dark' ? 'light' : 'dark';
    handleSetThemeMode(next);
  }, [theme, handleSetThemeMode]);

  const handleDimensionsDetected = useCallback((assetId: string, w: number, h: number, durationSec?: number) => {
    if (w <= 0 || h <= 0) return;
    const nextDim = `${w}×${h}`;
    const nextDur = durationSec && Number.isFinite(durationSec) ? formatDurationSec(durationSec) : null;
    setAssets((prev) =>
      prev.map((a) => {
        if (a.id !== assetId) return a;
        if (a.dimensions === nextDim && (!nextDur || a.duration === nextDur)) return a;
        return {
          ...a,
          dimensions: nextDim,
          duration: nextDur || a.duration,
          height: Math.max(150, Math.min(320, Math.round((200 * h) / Math.max(1, w)))),
        };
      })
    );
  }, []);

  const handleCaptureUrls = useCallback(
    async (urls: string[], folderOverride?: string, extraTags: string[] = []) => {
      const cleanUrls = urls.map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u));
      if (cleanUrls.length === 0) return;
      const targetFolder =
        folderOverride !== undefined ? folderOverride : isNonCollectionView(activeFolder) ? '' : activeFolder;

      showToast(
        cleanUrls.length === 1 ? 'Capturing media from URL...' : `Capturing ${cleanUrls.length} URLs...`,
        'arrows-clockwise'
      );

      const added: Asset[] = [];
      let duplicateHit: Asset | null = null;
      let lastSite = 'Web';
      let lastError = '';

      for (const url of cleanUrls) {
        if (!inTauri) {
          const existing = assets.find((a) => !a.trashed && a.url === url);
          if (existing) {
            duplicateHit = existing;
            continue;
          }
        }
        try {
          const res = await vaultApi.importFromUrl(url, targetFolder, extraTags);
          lastSite = res.sourceSite || 'Web';
          if (res.duplicate) {
            duplicateHit = res.asset;
          } else {
            added.push(res.asset);
          }
        } catch (err) {
          lastError = err instanceof Error ? err.message : 'Failed to capture URL';
        }
      }

      if (added.length > 0) {
        const addedIds = new Set(added.map((a) => a.id));
        setAssets((prev) => [...added, ...prev.filter((a) => !addedIds.has(a.id))]);
        setSelectedId(added[0].id);
        if (added[0].colors[0]) setActiveSwatchHex(added[0].colors[0]);
        setSync((s) => ({ ...s, totalAssets: s.totalAssets + added.length, lastSyncedLabel: 'Just now' }));
        const undoFn = async () => {
          setAssets((prev) => prev.filter((a) => !addedIds.has(a.id)));
          if (inTauri) {
            await Promise.all(added.map((a) => vaultApi.deleteAssetPermanently(a.id)));
          }
        };
        pushUndo({ label: `capture from ${lastSite}`, run: undoFn });
        const label =
          added.length === 1
            ? `Saved ${added[0].assetType === 'MP4' || added[0].assetType === 'WEBM' || added[0].assetType === 'MOV' ? 'video' : 'image'} from ${lastSite}`
            : `Saved ${added.length} items from URLs`;
        showToast(label, 'check', {
          undo: () => {
            undoStackRef.current.pop();
            undoFn().then(() => showToast('Capture undone', 'arrow-counter-clockwise')).catch(() => {});
          },
        });
      } else if (duplicateHit) {
        setSelectedId(duplicateHit.id);
        showToast('Already in your vault', 'check');
      } else {
        showToast(lastError || 'Could not capture media from URL', 'x', { isError: true });
      }
    },
    [activeFolder, assets, inTauri, pushUndo, showToast]
  );

  const handleCaptureFiles = useCallback(
    async (files: File[], folderOverride?: string) => {
      if (files.length === 0) return;
      const targetFolder =
        folderOverride !== undefined ? folderOverride : isNonCollectionView(activeFolder) ? '' : activeFolder;
      const added: Asset[] = [];
      let duplicateHit: Asset | null = null;
      for (const file of files) {
        try {
          const res = await vaultApi.importClipboardFile(file, targetFolder);
          if (res.duplicate) duplicateHit = res.asset;
          else added.push(res.asset);
        } catch {
          // continue remaining files
        }
      }
      if (added.length > 0) {
        const addedIds = new Set(added.map((a) => a.id));
        setAssets((prev) => [...added, ...prev.filter((a) => !addedIds.has(a.id))]);
        setSelectedId(added[0].id);
        if (added[0].colors[0]) setActiveSwatchHex(added[0].colors[0]);
        setSync((s) => ({ ...s, totalAssets: s.totalAssets + added.length, lastSyncedLabel: 'Just now' }));
        const undoFn = async () => {
          setAssets((prev) => prev.filter((a) => !addedIds.has(a.id)));
          if (inTauri) {
            await Promise.all(added.map((a) => vaultApi.deleteAssetPermanently(a.id)));
          }
        };
        pushUndo({ label: 'import', run: undoFn });
        showToast(
          added.length === 1 ? `Saved ${added[0].title}` : `Saved ${added.length} assets`,
          'check',
          {
            undo: () => {
              undoStackRef.current.pop();
              undoFn().then(() => showToast('Import undone', 'arrow-counter-clockwise')).catch(() => {});
            },
          }
        );
      } else if (duplicateHit) {
        setSelectedId(duplicateHit.id);
        showToast('Already in your vault', 'check');
      } else {
        showToast('Could not import dropped or pasted file', 'x', { isError: true });
      }
    },
    [activeFolder, inTauri, pushUndo, showToast]
  );

  const handlePasteFromClipboardButton = useCallback(async () => {
    setAddMenuOpen(false);
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();
        const files: File[] = [];
        let foundUrl = '';
        for (const item of items) {
          const imgType = item.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const ext = imgType.split('/')[1] || 'png';
            files.push(new File([blob], `clipboard-capture.${ext}`, { type: imgType }));
            continue;
          }
          if (item.types.includes('text/plain')) {
            const blob = await item.getType('text/plain');
            const text = await blob.text();
            const urls = extractUrlsFromText(text);
            if (urls.length > 0) {
              foundUrl = urls[0];
            }
          }
        }
        if (files.length > 0) {
          await handleCaptureFiles(files);
          return;
        }
        if (foundUrl) {
          await handleCaptureUrls([foundUrl]);
          return;
        }
      }
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        const urls = extractUrlsFromText(text);
        if (urls.length > 0) {
          await handleCaptureUrls(urls);
          return;
        }
      }
      showToast('Copy an image or URL, then press ⌘V anywhere', 'clipboard');
    } catch {
      showToast('Press ⌘V anywhere to paste from clipboard', 'clipboard');
    }
  }, [handleCaptureFiles, handleCaptureUrls, showToast]);

  // Global ⌘V Paste Capture (copied images, screenshots, or Savee/Designeer/Recent/Pinterest URLs)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (addUrlOpen || confirmState || cmdkOpen || vaultSheetOpen) return;
      const target = e.target as HTMLElement | null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;

      const dt = e.clipboardData;
      if (!dt) return;

      const mediaFiles: File[] = [];
      for (const item of Array.from(dt.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f && (f.type.startsWith('image/') || f.type.startsWith('video/'))) {
            mediaFiles.push(f);
          }
        }
      }
      if (mediaFiles.length > 0) {
        e.preventDefault();
        handleCaptureFiles(mediaFiles);
        return;
      }

      const plain = dt.getData('text/plain') || dt.getData('text/uri-list') || '';
      const urls = extractUrlsFromText(plain);
      if (urls.length > 0) {
        e.preventDefault();
        handleCaptureUrls(urls);
        return;
      }

      const html = dt.getData('text/html');
      if (html) {
        const htmlUrl = extractUrlFromHtml(html);
        if (htmlUrl) {
          e.preventDefault();
          handleCaptureUrls([htmlUrl]);
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addUrlOpen, confirmState, cmdkOpen, vaultSheetOpen, handleCaptureFiles, handleCaptureUrls]);

  const handleImportClick = useCallback(async () => {
    setAddMenuOpen(false);
    if (!inTauri) {
      fileInputRef.current?.click();
      return;
    }
    const targetFolder = isNonCollectionView(activeFolder) ? '' : activeFolder;
    try {
      const imported = await vaultApi.pickAndImportFiles(targetFolder);
      if (imported.length > 0) {
        setAssets((prev) => [...imported, ...prev]);
        setSelectedId(imported[0].id);
        setActiveSwatchHex(imported[0].colors[0] || '#6DB8DF');
        setSync((s) => ({ ...s, totalAssets: s.totalAssets + imported.length, lastSyncedLabel: 'Just now' }));
        const destLabel = targetFolder || 'Uncategorized';
        showToast(
          `Imported ${imported.length} ${imported.length === 1 ? 'asset' : 'assets'} into ${destLabel}`,
          'cloud-check'
        );
      }
    } catch {
      showToast('Failed to import files', 'x', { isError: true });
    }
  }, [inTauri, activeFolder, showToast]);

  const handleSyncNow = useCallback(async () => {
    try {
      const updated = await vaultApi.syncNow();
      if (updated) setSync(updated);
      else setSync((s) => ({ ...s, lastSyncedLabel: 'Just now' }));
      showToast('Kestrel Vault synced', 'cloud-check');
    } catch {
      showToast('Sync failed. Check vault folder permissions.', 'x', { isError: true });
    }
  }, [showToast]);

  const handleChooseVaultFolder = useCallback(async () => {
    try {
      const st = await vaultApi.pickVaultFolder();
      if (st) {
        setAssets(st.assets);
        setCollections(st.collections);
        setSync(st.sync);
        showToast('Switched Kestrel Vault folder', 'folder');
        setVaultSheetOpen(false);
      } else if (!inTauri) {
        showToast('Folder picker runs in the macOS desktop app', 'folder');
      }
    } catch {
      showToast('Could not open vault folder', 'x', { isError: true });
    }
  }, [inTauri, showToast]);

  const resolveCollectionGroup = useCallback(
    (folderName: string): string => {
      if (!folderName) return '';
      const hit = collections.find((c) => c.name === folderName || c.id === folderName);
      if (hit) return hit.parent || hit.name;
      return folderName;
    },
    [collections]
  );

  const handleUpdateAsset = useCallback(
    async (id: string, patch: Partial<Asset>) => {
      let previous: Asset | undefined;
      setAssets((prev) =>
        prev.map((a) => {
          if (a.id !== id) return a;
          previous = a;
          return { ...a, ...patch };
        })
      );
      try {
        await vaultApi.updateAsset({
          id,
          title: patch.title,
          notes: patch.notes,
          url: patch.url,
          rating: patch.rating,
          folder: patch.folder,
          collectionGroup: patch.collectionGroup,
          bookmarked: patch.bookmarked,
          trashed: patch.trashed,
        });
      } catch {
        if (previous) {
          const rollback = previous;
          setAssets((prev) => prev.map((a) => (a.id === id ? rollback : a)));
        }
        showToast('Failed to save changes', 'x', { isError: true });
      }
    },
    [showToast]
  );

  const handleMoveAssets = useCallback(
    async (ids: string[], targetFolder: string, recordUndo = true) => {
      if (ids.length === 0) return;
      const group = resolveCollectionGroup(targetFolder);
      const idSet = new Set(ids);
      const prevLocations = assets
        .filter((a) => idSet.has(a.id))
        .map((a) => ({ id: a.id, folder: a.folder, collectionGroup: a.collectionGroup }));

      setAssets((prev) =>
        prev.map((a) => (idSet.has(a.id) ? { ...a, folder: targetFolder, collectionGroup: group } : a))
      );

      try {
        await Promise.all(
          ids.map((id) => vaultApi.updateAsset({ id, folder: targetFolder, collectionGroup: group }))
        );
      } catch {
        const restoreMap = new Map(prevLocations.map((p) => [p.id, p]));
        setAssets((prev) =>
          prev.map((a) => {
            const old = restoreMap.get(a.id);
            return old ? { ...a, folder: old.folder, collectionGroup: old.collectionGroup } : a;
          })
        );
        showToast('Failed to move assets', 'x', { isError: true });
        return;
      }

      const label = targetFolder || 'Uncategorized';
      const undoFn = async () => {
        const restoreMap = new Map(prevLocations.map((p) => [p.id, p]));
        setAssets((prev) =>
          prev.map((a) => {
            const old = restoreMap.get(a.id);
            return old ? { ...a, folder: old.folder, collectionGroup: old.collectionGroup } : a;
          })
        );
        await Promise.all(
          prevLocations.map((p) =>
            vaultApi.updateAsset({ id: p.id, folder: p.folder, collectionGroup: p.collectionGroup })
          )
        );
      };

      if (recordUndo && prevLocations.length > 0) {
        pushUndo({ label: `move to ${label}`, run: undoFn });
        showToast(
          ids.length === 1 ? `Moved to ${label}` : `Moved ${ids.length} assets to ${label}`,
          'folder',
          {
            undo: () => {
              undoStackRef.current.pop();
              undoFn().then(() => showToast('Move undone', 'arrow-counter-clockwise')).catch(() => {
                showToast('Could not undo move', 'x', { isError: true });
              });
            },
          }
        );
      } else {
        showToast(
          ids.length === 1 ? `Moved to ${label}` : `Moved ${ids.length} assets to ${label}`,
          'folder'
        );
      }
    },
    [assets, resolveCollectionGroup, pushUndo, showToast]
  );

  const handleTrashAssets = useCallback(
    async (ids: string[], trashed: boolean, recordUndo = true) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const prevStates = assets
        .filter((a) => idSet.has(a.id))
        .map((a) => ({ id: a.id, trashed: a.trashed }));

      setAssets((prev) => prev.map((a) => (idSet.has(a.id) ? { ...a, trashed } : a)));
      setSelectedIds([]);

      try {
        await Promise.all(ids.map((id) => vaultApi.updateAsset({ id, trashed })));
      } catch {
        const map = new Map(prevStates.map((p) => [p.id, p.trashed]));
        setAssets((prev) => prev.map((a) => (map.has(a.id) ? { ...a, trashed: map.get(a.id)! } : a)));
        showToast('Failed to update Trash state', 'x', { isError: true });
        return;
      }

      const undoFn = async () => {
        const map = new Map(prevStates.map((p) => [p.id, p.trashed]));
        setAssets((prev) => prev.map((a) => (map.has(a.id) ? { ...a, trashed: map.get(a.id)! } : a)));
        await Promise.all(prevStates.map((p) => vaultApi.updateAsset({ id: p.id, trashed: p.trashed })));
      };

      const msg = trashed
        ? ids.length === 1
          ? 'Moved to Trash'
          : `Moved ${ids.length} assets to Trash`
        : ids.length === 1
          ? 'Restored from Trash'
          : `Restored ${ids.length} assets`;

      if (recordUndo && prevStates.length > 0) {
        pushUndo({ label: trashed ? 'move to Trash' : 'restore', run: undoFn });
        showToast(msg, trashed ? 'trash' : 'arrow-counter-clockwise', {
          undo: () => {
            undoStackRef.current.pop();
            undoFn().then(() => showToast('Action undone', 'arrow-counter-clockwise')).catch(() => {
              showToast('Could not undo action', 'x', { isError: true });
            });
          },
        });
      } else {
        showToast(msg, trashed ? 'trash' : 'arrow-counter-clockwise');
      }
    },
    [assets, pushUndo, showToast]
  );

  const executeDeletePermanently = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const backup = assets;
      setAssets((prev) => prev.filter((a) => !idSet.has(a.id)));
      setSelectedIds([]);
      setLightboxOpen(false);
      applyParentDepth(0);

      try {
        await Promise.all(ids.map((id) => vaultApi.deleteAssetPermanently(id)));
        showToast(
          ids.length === 1 ? 'Deleted permanently' : `Deleted ${ids.length} assets permanently`,
          'trash'
        );
      } catch {
        setAssets(backup);
        showToast('Failed to delete permanently', 'x', { isError: true });
      }
    },
    [assets, applyParentDepth, showToast]
  );

  const requestDeletePermanently = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const first = assets.find((a) => a.id === ids[0]);
      const title = ids.length === 1 ? 'Delete permanently?' : `Delete ${ids.length} assets permanently?`;
      const description =
        ids.length === 1 && first
          ? `"${first.title}" will be permanently removed from your vault. This cannot be undone.`
          : `These ${ids.length} assets will be permanently removed from your vault. This cannot be undone.`;
      setConfirmState({
        title,
        description,
        confirmLabel: 'Delete Permanently',
        danger: true,
        onCancel: () => setConfirmState(null),
        onConfirm: () => {
          setConfirmState(null);
          executeDeletePermanently(ids);
        },
      });
    },
    [assets, executeDeletePermanently]
  );

  const executeEmptyTrash = useCallback(async () => {
    const trashedCount = assets.filter((a) => a.trashed).length;
    if (trashedCount === 0) return;
    const backup = assets;
    setAssets((prev) => prev.filter((a) => !a.trashed));
    setSelectedIds([]);
    try {
      await vaultApi.emptyTrash();
      showToast(`Emptied ${trashedCount} ${trashedCount === 1 ? 'item' : 'items'} from Trash`, 'trash');
    } catch {
      setAssets(backup);
      showToast('Failed to empty Trash', 'x', { isError: true });
    }
  }, [assets, showToast]);

  const requestEmptyTrash = useCallback(() => {
    const trashedCount = assets.filter((a) => a.trashed).length;
    if (trashedCount === 0) return;
    setConfirmState({
      title: 'Empty Trash?',
      description: `Permanently delete ${trashedCount} ${trashedCount === 1 ? 'item' : 'items'} from Trash. This cannot be undone.`,
      confirmLabel: 'Empty Trash',
      danger: true,
      onCancel: () => setConfirmState(null),
      onConfirm: () => {
        setConfirmState(null);
        executeEmptyTrash();
      },
    });
  }, [assets, executeEmptyTrash]);

  const handleAddTag = useCallback(
    async (assetId: string, raw: string, silent = false) => {
      const clean = raw.trim().replace(/^#+/, '');
      if (!clean) return;
      const backup = assets;
      try {
        const persisted = await vaultApi.addTag(assetId, clean);
        setAssets((prev) =>
          prev.map((a) => {
            if (a.id !== assetId) return a;
            if (persisted) return { ...a, tags: persisted };
            if (a.tags.some((t) => t.toLowerCase() === clean.toLowerCase())) return a;
            return { ...a, tags: [...a.tags, clean] };
          })
        );
        if (!silent) showToast(`Added tag "${clean}"`, 'tag');
      } catch {
        setAssets(backup);
        if (!silent) showToast('Failed to add tag', 'x', { isError: true });
      }
    },
    [assets, showToast]
  );

  const handleBatchAddTag = useCallback(
    async (raw: string) => {
      const clean = raw.trim().replace(/^#+/, '');
      if (!clean || selectedIds.length === 0) return;
      try {
        await Promise.all(selectedIds.map((id) => handleAddTag(id, clean, true)));
        showToast(
          `Tagged ${selectedIds.length} ${selectedIds.length === 1 ? 'asset' : 'assets'} with #${clean}`,
          'tag'
        );
      } catch {
        showToast('Failed to tag selected assets', 'x', { isError: true });
      }
    },
    [selectedIds, handleAddTag, showToast]
  );

  const handleRemoveTag = useCallback(
    async (assetId: string, tag: string) => {
      const backup = assets;
      setAssets((prev) =>
        prev.map((a) => (a.id === assetId ? { ...a, tags: a.tags.filter((t) => t !== tag) } : a))
      );
      try {
        const persisted = await vaultApi.removeTag(assetId, tag);
        if (persisted) {
          setAssets((prev) => prev.map((a) => (a.id === assetId ? { ...a, tags: persisted } : a)));
        }
      } catch {
        setAssets(backup);
        showToast('Failed to remove tag', 'x', { isError: true });
      }
    },
    [assets, showToast]
  );

  const handleCopyFile = useCallback(
    async (asset: Asset) => {
      try {
        await vaultApi.copyFile(asset.id, asset.filename);
        showToast(`Copied ${asset.filename}`, 'copy');
      } catch {
        showToast('Could not copy to clipboard', 'x', { isError: true });
      }
    },
    [showToast]
  );

  const handleCopyHex = useCallback(
    async (hex: string) => {
      try {
        await vaultApi.copyText(hex);
        showToast(`Copied ${hex}`, 'copy');
      } catch {
        showToast('Could not copy hex color', 'x', { isError: true });
      }
    },
    [showToast]
  );

  const handleOpenAsset = useCallback(
    async (asset: Asset) => {
      try {
        await vaultApi.openAsset(asset.id);
        showToast(`Opened ${asset.filename}`, 'arrow-square-out');
      } catch {
        showToast('Could not open file', 'x', { isError: true });
      }
    },
    [showToast]
  );

  const handleRevealFinder = useCallback(
    async (asset: Asset) => {
      try {
        await vaultApi.revealInFinder(asset.id);
        showToast(`Revealed ${asset.filename} in Finder`, 'export');
      } catch {
        showToast('Could not reveal file in Finder', 'x', { isError: true });
      }
    },
    [showToast]
  );

  const handleFilterByColor = useCallback(
    (hex: string) => {
      setColorFilterHex((prev) => {
        const next = prev?.toLowerCase() === hex.toLowerCase() ? null : hex;
        if (next) showToast(`Matching colors near ${next}`, 'swatches');
        else showToast('Color filter cleared', 'x');
        return next;
      });
    },
    [showToast]
  );

  const handleFilterByTag = useCallback(
    (tag: string) => {
      setActiveFolder('All Tags');
      setActiveTagFilter(tag);
      setSelectedIds([]);
      showToast(`Filtered by #${tag}`, 'tag');
    },
    [showToast]
  );

  const stepAsset = useCallback(
    (delta: number, syncMultiSelection = false, extendSelection = false) => {
      if (!filteredAssets.length) return;
      const idx = filteredAssets.findIndex((a) => a.id === selectedId);
      const baseIdx = idx === -1 ? (delta > 0 ? -1 : 0) : idx;
      const next = filteredAssets[(baseIdx + delta + filteredAssets.length) % filteredAssets.length];
      setSelectedId(next.id);
      setActiveSwatchHex(next.colors[0] || '#6DB8DF');
      if (syncMultiSelection) {
        if (extendSelection) {
          setSelectedIds((prev) => (prev.includes(next.id) ? prev : [...prev, next.id]));
        } else {
          setSelectedIds([next.id]);
          anchorIdRef.current = next.id;
        }
        const cardEl = galleryScrollRef.current?.querySelector<HTMLElement>(`.asset-card[data-asset-id="${next.id}"]`);
        cardEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    },
    [filteredAssets, selectedId]
  );

  useEffect(() => {
    if (!lightboxOpen || !selectedId) return;
    setRecentViewedIds((prev) => {
      const next = [selectedId, ...prev.filter((id) => id !== selectedId)].slice(0, 12);
      try {
        localStorage.setItem('kestrel-recent-viewed', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, [lightboxOpen, selectedId]);

  const handleClearRecentViewed = useCallback(() => {
    setRecentViewedIds([]);
    try {
      localStorage.setItem('kestrel-recent-viewed', '[]');
    } catch {
      // ignore storage errors
    }
  }, []);

  const openLightboxFor = useCallback(
    (assetId: string, rect: DOMRect | null) => {
      setSelectedId(assetId);
      const hit = assets.find((a) => a.id === assetId);
      if (hit?.colors[0]) setActiveSwatchHex(hit.colors[0]);
      setLightboxSourceRect(rect);
      setLightboxOpen(true);
    },
    [assets]
  );

  const handleCardClick = useCallback(
    (e: React.MouseEvent<HTMLElement>, asset: Asset) => {
      if (e.metaKey || e.ctrlKey) {
        e.preventDefault();
        setSelectedId(asset.id);
        if (asset.colors[0]) setActiveSwatchHex(asset.colors[0]);
        anchorIdRef.current = asset.id;
        setSelectMode(true);
        setSelectedIds((prev) =>
          prev.includes(asset.id) ? prev.filter((id) => id !== asset.id) : [...prev, asset.id]
        );
        return;
      }

      if (e.shiftKey) {
        e.preventDefault();
        setSelectMode(true);
        const anchorId = anchorIdRef.current || selectedId;
        const startIdx = filteredAssets.findIndex((a) => a.id === anchorId);
        const endIdx = filteredAssets.findIndex((a) => a.id === asset.id);
        if (startIdx !== -1 && endIdx !== -1) {
          const [lo, hi] = startIdx < endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          setSelectedIds(filteredAssets.slice(lo, hi + 1).map((a) => a.id));
        } else {
          setSelectedIds([asset.id]);
        }
        setSelectedId(asset.id);
        if (asset.colors[0]) setActiveSwatchHex(asset.colors[0]);
        return;
      }

      if (selectMode) {
        e.preventDefault();
        setSelectedId(asset.id);
        if (asset.colors[0]) setActiveSwatchHex(asset.colors[0]);
        anchorIdRef.current = asset.id;
        setSelectedIds((prev) =>
          prev.includes(asset.id) ? prev.filter((id) => id !== asset.id) : [...prev, asset.id]
        );
        return;
      }

      setSelectedIds([]);
      anchorIdRef.current = asset.id;
      const cardEl = e.currentTarget.closest('.asset-card');
      openLightboxFor(asset.id, cardEl ? cardEl.getBoundingClientRect() : e.currentTarget.getBoundingClientRect());
    },
    [filteredAssets, selectedId, selectMode, openLightboxFor]
  );

  // Collection management: create, rename, change icon, delete (confirmed), reorder
  const handleChangeCollectionIcon = useCallback(
    async (col: Collection, newIcon: string) => {
      if (!newIcon || newIcon === col.icon) return;
      const prevCols = collections;
      setCollections((prev) =>
        prev.map((c) => (c.id === col.id ? { ...c, icon: newIcon } : c))
      );
      try {
        await vaultApi.updateCollectionIcon(col.id, newIcon);
        showToast(`Updated icon for "${col.name}"`, newIcon);
      } catch {
        setCollections(prevCols);
        showToast('Failed to update collection icon', 'x', { isError: true });
      }
    },
    [collections, showToast]
  );

  const openIconPicker = useCallback((anchor: IconPickerAnchor) => {
    iconPickerOpenRef.current = true;
    setIconPicker(anchor);
  }, []);

  const closeIconPicker = useCallback(() => {
    iconPickerOpenRef.current = false;
    setIconPicker(null);
    requestAnimationFrame(() => {
      if (rootColInputRef.current) rootColInputRef.current.focus();
      else if (subColInputRef.current) subColInputRef.current.focus();
      else if (renameColInputRef.current) renameColInputRef.current.focus();
    });
  }, []);

  const commitNewRootCollection = async () => {
    if (iconPickerOpenRef.current) return;
    const clean = rootCollectionDraft.trim();
    const chosenIcon = rootCollectionIcon || 'folder';
    setRootCollectionDraft('');
    setRootCollectionIcon('folder');
    setAddingRootCollection(false);
    if (!clean) return;
    try {
      const col = await vaultApi.createCollection(clean, null, chosenIcon);
      await vaultApi.updateCollectionIcon(col.id, chosenIcon).catch(() => {});
      setCollections((prev) => [...prev.filter((c) => c.id !== col.id), { ...col, icon: chosenIcon }]);
      selectFolder(col.name);
      showToast(`Created collection "${col.name}"`, chosenIcon);
    } catch {
      showToast('Failed to create collection', 'x', { isError: true });
    }
  };

  const commitNewSubCollection = async (parentName: string) => {
    if (iconPickerOpenRef.current) return;
    const clean = subCollectionDraft.trim();
    const chosenIcon = subCollectionIcon || 'cube';
    setSubCollectionDraft('');
    setSubCollectionIcon('cube');
    setAddingSubParent(null);
    if (!clean) return;
    try {
      const col = await vaultApi.createCollection(clean, parentName, chosenIcon);
      await vaultApi.updateCollectionIcon(col.id, chosenIcon).catch(() => {});
      setCollections((prev) => [...prev.filter((c) => c.id !== col.id), { ...col, icon: chosenIcon }]);
      setExpandedGroups((prev) => ({ ...prev, [parentName]: true }));
      selectFolder(col.name);
      showToast(`Added "${col.name}" under ${parentName}`, chosenIcon);
    } catch {
      showToast('Failed to add sub-collection', 'x', { isError: true });
    }
  };

  const startRenamingCollection = (col: Collection) => {
    setCollectionMenu(null);
    setRenamingCollectionId(col.id);
    setRenameDraft(col.name);
  };

  const commitRenameCollection = async (col: Collection) => {
    if (iconPickerOpenRef.current) return;
    const clean = renameDraft.trim();
    setRenamingCollectionId(null);
    setRenameDraft('');
    if (!clean || clean === col.name) return;
    if (collections.some((c) => c.id !== col.id && c.name.toLowerCase() === clean.toLowerCase())) {
      showToast(`"${clean}" already exists`, 'x', { isError: true });
      return;
    }

    const prevCols = collections;
    const prevAssets = assets;
    setCollections((prev) =>
      prev.map((c) => {
        if (c.id === col.id) return { ...c, id: clean, name: clean };
        if (c.parent === col.name) return { ...c, parent: clean };
        return c;
      })
    );
    setAssets((prev) =>
      prev.map((a) => ({
        ...a,
        folder: a.folder === col.name ? clean : a.folder,
        collectionGroup: a.collectionGroup === col.name ? clean : a.collectionGroup,
      }))
    );
    setExpandedGroups((prev) => {
      if (!(col.name in prev)) return prev;
      const next = { ...prev, [clean]: prev[col.name] };
      delete next[col.name];
      return next;
    });
    if (activeFolder === col.name) setActiveFolder(clean);

    try {
      await vaultApi.renameCollection(col.id, clean);
      showToast(`Renamed to "${clean}"`, 'pencil-simple');
    } catch {
      setCollections(prevCols);
      setAssets(prevAssets);
      if (activeFolder === clean) setActiveFolder(col.name);
      showToast('Failed to rename collection', 'x', { isError: true });
    }
  };

  const executeDeleteCollection = async (col: Collection) => {
    const childNames = new Set(collections.filter((c) => c.parent === col.name).map((c) => c.name));
    const prevCols = collections;
    const prevAssets = assets;
    const prevFolder = activeFolder;

    setCollections((prev) => prev.filter((c) => c.id !== col.id && c.parent !== col.name));
    setAssets((prev) =>
      prev.map((a) => {
        if (a.folder === col.name || childNames.has(a.folder) || a.collectionGroup === col.name) {
          return { ...a, folder: '', collectionGroup: '' };
        }
        return a;
      })
    );
    if (activeFolder === col.name || childNames.has(activeFolder)) {
      setActiveFolder('All Assets');
    }

    try {
      await vaultApi.deleteCollection(col.id);
      showToast(`Deleted "${col.name}" (assets kept in Uncategorized)`, 'trash');
    } catch {
      setCollections(prevCols);
      setAssets(prevAssets);
      setActiveFolder(prevFolder);
      showToast('Failed to delete collection', 'x', { isError: true });
    }
  };

  const requestDeleteCollection = (col: Collection) => {
    setCollectionMenu(null);
    const childCount = collections.filter((c) => c.parent === col.name).length;
    const childNote =
      childCount > 0
        ? `This will also remove ${childCount} nested ${childCount === 1 ? 'sub-collection' : 'sub-collections'}. `
        : '';
    setConfirmState({
      title: `Delete "${col.name}"?`,
      description: `${childNote}All assets inside will be kept safely in Uncategorized.`,
      confirmLabel: 'Delete Collection',
      danger: true,
      onCancel: () => setConfirmState(null),
      onConfirm: () => {
        setConfirmState(null);
        executeDeleteCollection(col);
      },
    });
  };

  const handleReorderCollection = useCallback(
    (sourceId: string, targetId: string) => {
      if (sourceId === targetId) return;
      setCollections((prev) => {
        const src = prev.find((c) => c.id === sourceId);
        const tgt = prev.find((c) => c.id === targetId);
        if (!src || !tgt || (src.parent || null) !== (tgt.parent || null)) return prev;
        const next = [...prev];
        const fromIdx = next.findIndex((c) => c.id === sourceId);
        const toIdx = next.findIndex((c) => c.id === targetId);
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        const reordered = next.map((c, idx) => ({ ...c, sortOrder: idx + 1 }));
        vaultApi.reorderCollections(reordered.map((c) => c.id)).catch(() => {
          showToast('Failed to save collection order', 'x', { isError: true });
        });
        return reordered;
      });
    },
    [showToast]
  );

  // Global macOS Keyboard Shortcuts + Gallery Arrow Navigation + ⌘Z Undo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmState) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setLightboxOpen(false);
        setVaultSheetOpen(false);
        setProfileMenuOpen(false);
        setAddMenuOpen(false);
        setCmdkOpen((o) => !o);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleImportClick();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'u') {
        e.preventDefault();
        setAddMenuOpen(false);
        setCmdkOpen(false);
        setVaultSheetOpen(false);
        setAddUrlOpen(true);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSyncNow();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setSidebarCollapsed((c) => !c);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setInspectorCollapsed((c) => !c);
        return;
      }

      if (cmdkOpen || vaultSheetOpen || addUrlOpen) {
        if (e.key === 'Escape' && vaultSheetOpen) {
          e.preventDefault();
          setVaultSheetOpen(false);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !lightboxOpen) {
        if (undoStackRef.current.length > 0) {
          e.preventDefault();
          triggerUndo();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && !lightboxOpen) {
        e.preventDefault();
        setSelectedIds(filteredAssets.map((a) => a.id));
        if (filteredAssets[0]) {
          setSelectedId(filteredAssets[0].id);
          anchorIdRef.current = filteredAssets[0].id;
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && !lightboxOpen) {
        if (!window.getSelection()?.toString() && selectedAsset) {
          e.preventDefault();
          handleCopyFile(selectedAsset);
          return;
        }
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === ' ') {
        if (target?.closest('button, [role="slider"], [role="option"]')) return;
        if (lightboxOpen) return; // Handled by FluidLightbox for smooth coordinated exit
        e.preventDefault();
        if (selectedAsset) {
          const cardEl = document.querySelector(`.asset-card[data-asset-id="${selectedAsset.id}"]`);
          openLightboxFor(selectedAsset.id, cardEl ? cardEl.getBoundingClientRect() : null);
        }
        return;
      }

      if (e.key === 'Escape') {
        if (lightboxOpen) return; // Handled by FluidLightbox for smooth coordinated exit
        if (collectionMenu) {
          setCollectionMenu(null);
        } else if (profileMenuOpen || addMenuOpen) {
          setProfileMenuOpen(false);
          setAddMenuOpen(false);
        } else if (selectedIds.length > 0 || selectMode) {
          e.preventDefault();
          setSelectedIds([]);
          setSelectMode(false);
          setBatchColTargetIds(null);
          setCardColMenu(null);
        } else if (colorFilterHex) {
          setColorFilterHex(null);
        } else if (activeTagFilter) {
          setActiveTagFilter(null);
        }
        return;
      }

      if (e.key === 't' || e.key === 'T') {
        toggleTheme();
        return;
      }

      if (lightboxOpen) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          stepAsset(1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          stepAsset(-1);
        }
        return;
      }

      // Main gallery keyboard navigation & guarded trash shortcut
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        if (target?.closest('[role="slider"]')) return;
        e.preventDefault();
        stepAsset(1, true, e.shiftKey);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        if (target?.closest('[role="slider"]')) return;
        e.preventDefault();
        stepAsset(-1, true, e.shiftKey);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        // Guarded: only trash when items are explicitly visibly selected
        if (selectedIds.length > 0 && activeFolder !== 'Trash') {
          e.preventDefault();
          handleTrashAssets(selectedIds, true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    confirmState,
    cmdkOpen,
    vaultSheetOpen,
    addUrlOpen,
    addMenuOpen,
    lightboxOpen,
    collectionMenu,
    profileMenuOpen,
    selectMode,
    colorFilterHex,
    activeTagFilter,
    selectedIds,
    selectedAsset,
    filteredAssets,
    activeFolder,
    handleImportClick,
    handleSyncNow,
    handleCopyFile,
    handleTrashAssets,
    triggerUndo,
    toggleTheme,
    stepAsset,
    openLightboxFor,
    applyParentDepth,
  ]);

  // Balanced masonry column bucketing using true image aspect ratios
  const masonryColumns = useMemo(() => {
    const cols: Asset[][] = Array.from({ length: columns }, () => []);
    const colHeights = Array.from({ length: columns }, () => 0);
    filteredAssets.forEach((asset) => {
      let shortest = 0;
      for (let i = 1; i < columns; i++) {
        if (colHeights[i] < colHeights[shortest]) shortest = i;
      }
      cols[shortest].push(asset);
      colHeights[shortest] += getAssetHeightRatio(asset) + 0.08;
    });
    return cols;
  }, [filteredAssets, columns]);

  const folderCount = useCallback(
    (id: string) => {
      const live = assets.filter((a) => !a.trashed);
      if (id === 'All Assets') return live.length;
      if (id === 'Trash') return assets.filter((a) => a.trashed).length;
      if (id === 'Uncategorized') return live.filter((a) => !a.folder || a.tags.length === 0).length;
      if (id === 'All Tags') return new Set(live.flatMap((a) => a.tags)).size;
      if (id === 'Bookmarks') return live.filter((a) => a.bookmarked).length;
      if (id === 'Added This Week') return live.filter((a) => isWithinLastDays(a.imported, 7)).length;
      if (id === 'Design Files')
        return live.filter(
          (a) =>
            a.folder === 'Design Files' ||
            a.collectionGroup === 'Design Files' ||
            a.assetType === 'SVG' ||
            a.assetType === 'MP4' ||
            a.assetType === 'FIG'
        ).length;
      if (id === 'Figma & Paper')
        return live.filter((a) => a.assetType === 'FIG' || a.assetType === 'PAPER' || a.folder === 'Figma & Paper' || a.folder === 'Design Files').length;
      if (id === 'Vector SVGs') return live.filter((a) => a.assetType === 'SVG' || a.folder === 'Vector SVGs').length;
      if (id === 'Motion Clips')
        return live.filter((a) => a.assetType === 'MP4' || a.assetType === 'MOV' || !!a.duration || a.folder === 'Motion Clips').length;
      return live.filter((a) => a.folder === id || a.collectionGroup === id).length;
    },
    [assets]
  );

  const rootCollections = useMemo(
    () => collections.filter((c) => !c.parent).sort((a, b) => a.sortOrder - b.sortOrder),
    [collections]
  );

  const toggleGroup = useCallback(
    (groupName: string) => {
      hideSidebarHoverFollow();
      setExpandedGroups((prev) => {
        const nextOpen = !prev[groupName];
        if (!nextOpen) {
          const childNames = collections.filter((c) => c.parent === groupName).map((c) => c.name);
          if (childNames.includes(activeFolder)) {
            setActiveFolder(groupName);
          }
        }
        return { ...prev, [groupName]: nextOpen };
      });
    },
    [collections, activeFolder, hideSidebarHoverFollow]
  );

  const activeHex =
    selectedAsset && selectedAsset.colors.includes(activeSwatchHex)
      ? activeSwatchHex
      : selectedAsset?.colors[0] || '#6DB8DF';

  const handleAssetDropOnTarget = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    setDropTargetId(null);
    const rawAssets = e.dataTransfer.getData(ASSET_DRAG_MIME);
    if (rawAssets) {
      try {
        const ids: string[] = JSON.parse(rawAssets);
        if (targetId === 'Trash') {
          handleTrashAssets(ids, true);
        } else if (targetId === 'Uncategorized') {
          handleMoveAssets(ids, '');
        } else {
          handleMoveAssets(ids, targetId);
        }
      } catch {
        // Ignore malformed drag payload
      }
      return;
    }
    const draggedCol = e.dataTransfer.getData(COLLECTION_DRAG_MIME) || draggedCollectionId;
    if (draggedCol && targetId !== 'Trash' && targetId !== 'Uncategorized') {
      handleReorderCollection(draggedCol, targetId);
      setDraggedCollectionId(null);
      return;
    }

    // External browser/Finder drop directly onto a Sidebar collection
    const destFolder = targetId === 'Uncategorized' || targetId === 'Trash' ? '' : targetId;
    const droppedFiles = Array.from(e.dataTransfer.files || []).filter(
      (f) => f.type.startsWith('image/') || f.type.startsWith('video/')
    );
    if (droppedFiles.length > 0) {
      handleCaptureFiles(droppedFiles, destFolder);
      return;
    }
    const uriList = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '';
    const urls = extractUrlsFromText(uriList);
    if (urls.length > 0) {
      handleCaptureUrls(urls, destFolder);
      return;
    }
    const html = e.dataTransfer.getData('text/html');
    const htmlUrl = html ? extractUrlFromHtml(html) : null;
    if (htmlUrl) {
      handleCaptureUrls([htmlUrl], destFolder);
    }
  };

  const openCollectionContextMenu = (e: React.MouseEvent, col: Collection) => {
    e.preventDefault();
    e.stopPropagation();
    const rowEl = (e.currentTarget as HTMLElement).closest('.nav-row') || (e.currentTarget as HTMLElement);
    const rowRect = rowEl.getBoundingClientRect();
    const menuW = 184;
    const menuH = 160;
    const x = Math.min(e.clientX, window.innerWidth - menuW - 12);
    const y = Math.min(e.clientY, window.innerHeight - menuH - 12);
    setCollectionMenu({ col, x, y, rowRect });
  };

  const trashedTotal = useMemo(() => assets.filter((a) => a.trashed).length, [assets]);

  return (
    <div className="kestrel-app">
      <div className="kestrel-window" ref={windowRef}>
        {/* LEFT TRANSLUCENT SIDEBAR */}
        <aside className={`sidebar ${sidebarCollapsed ? 'is-collapsed' : ''}`} aria-label="Vault navigation" aria-hidden={sidebarCollapsed}>
          <div className="sidebar-inner">
          <div className="sidebar-scroll-shell">
          <div
            className="sidebar-top"
            ref={sidebarTopRef}
            onScroll={() => {
              updateSidebarFollow(false);
              updateSidebarScrollFade();
            }}
            onMouseMove={handleSidebarHoverMove}
            onMouseLeave={hideSidebarHoverFollow}
          >
            <div className="sidebar-hover-follow" ref={sidebarHoverFollowRef} aria-hidden="true" />
            <div className="sidebar-active-follow" ref={sidebarFollowRef} aria-hidden="true" />

            <div className="window-controls-row" data-tauri-drag-region>
              {inTauri ? (
                <div className="traffic-lights-native-spacer" data-tauri-drag-region />
              ) : (
                <div className="traffic-lights" aria-hidden="true">
                  <span className="tl tl-red" />
                  <span className="tl tl-yellow" />
                  <span className="tl tl-green" />
                </div>
              )}
              <div className="sidebar-chrome-btns">
                <button
                  className={`icon-btn-sm sidebar-toggle-btn pressable ${!sidebarCollapsed ? 'is-active' : ''}`}
                  onClick={() => setSidebarCollapsed((c) => !c)}
                  title="Toggle Sidebar (⌘\)"
                  aria-label="Toggle sidebar"
                >
                  <PhIcon name="sidebar-simple" size={17} />
                </button>
              </div>
            </div>

            <div className="sidebar-sections-stack">
              <div className="nav-section">
                {NAV_TOP.map((item) => {
                  const droppable = item.id === 'Trash' || item.id === 'Uncategorized';
                  return (
                    <button
                      key={item.id}
                      className={`nav-row pressable ${activeFolder === item.id ? 'is-active' : ''} ${dropTargetId === item.id ? 'is-drop-target' : ''}`}
                      onClick={() => selectFolder(item.id)}
                      onDragOver={(e) => {
                        if (!droppable) return;
                        if (e.dataTransfer.types.includes(ASSET_DRAG_MIME)) {
                          e.preventDefault();
                          setDropTargetId(item.id);
                        }
                      }}
                      onDragLeave={() => {
                        if (dropTargetId === item.id) setDropTargetId(null);
                      }}
                      onDrop={(e) => {
                        if (droppable) handleAssetDropOnTarget(e, item.id);
                      }}
                    >
                      <PhIcon name={item.icon} size={18} />
                      <span className="nav-label">{item.id}</span>
                      <span className="nav-count">{folderCount(item.id)}</span>
                    </button>
                  );
                })}
              </div>

              <div className="nav-section">
                <div className="nav-section-header">
                  <span className="sidebar-section-title">Smart views</span>
                </div>
                {SMART_VIEWS.map((item) => (
                  <button
                    key={item.id}
                    className={`nav-row pressable ${activeFolder === item.id ? 'is-active' : ''}`}
                    onClick={() => selectFolder(item.id)}
                  >
                    <PhIcon name={item.icon} size={18} />
                    <span className="nav-label">{item.id}</span>
                    <span className="nav-count">{folderCount(item.id)}</span>
                  </button>
                ))}
              </div>

              <div className="nav-section">
                <div className="nav-section-header is-collections">
                  <span className="sidebar-section-title">Collections</span>
                  <button
                    className="icon-btn-sm collections-add-btn pressable"
                    onClick={() => {
                      setAddingSubParent(null);
                      setRootCollectionIcon('folder');
                      setAddingRootCollection(true);
                    }}
                    title="New Collection"
                    aria-label="New Collection"
                  >
                    <PhIcon name="plus" size={12} />
                  </button>
                </div>

                {rootCollections.map((col) => {
                  const allChildren = collections
                    .filter((c) => c.parent === col.name)
                    .sort((a, b) => a.sortOrder - b.sortOrder);
                  const isAddingChildHere = addingSubParent === col.name;
                  const hasChildren = allChildren.length > 0 || isAddingChildHere;
                  const isOpen = isAddingChildHere || !!expandedGroups[col.name];
                  const isRenaming = renamingCollectionId === col.id;

                  return (
                    <React.Fragment key={col.id}>
                      <div
                        draggable={!isRenaming}
                        className={`nav-row nav-row-shell ${activeFolder === col.name ? 'is-active' : ''} ${isRenaming ? 'is-editing' : ''} ${dropTargetId === col.id ? 'is-drop-target' : ''}`}
                        onContextMenu={(e) => openCollectionContextMenu(e, col)}
                        onDragStart={(e) => {
                          setDraggedCollectionId(col.id);
                          e.dataTransfer.setData(COLLECTION_DRAG_MIME, col.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragEnd={() => {
                          setDraggedCollectionId(null);
                          setDropTargetId(null);
                        }}
                        onDragOver={(e) => {
                          if (
                            e.dataTransfer.types.includes(ASSET_DRAG_MIME) ||
                            e.dataTransfer.types.includes(COLLECTION_DRAG_MIME) ||
                            e.dataTransfer.types.includes('Files') ||
                            e.dataTransfer.types.includes('text/uri-list')
                          ) {
                            e.preventDefault();
                            setDropTargetId(col.id);
                          }
                        }}
                        onDragLeave={() => {
                          if (dropTargetId === col.id) setDropTargetId(null);
                        }}
                        onDrop={(e) => handleAssetDropOnTarget(e, col.name)}
                      >
                        {isRenaming ? (
                          <div className="nav-row-main">
                            {hasChildren && (
                              <span className={`tree-caret ${isOpen ? 'is-open' : ''}`} aria-hidden="true">
                                <PhIcon name="caret-right-fill" size={11} />
                              </span>
                            )}
                            <button
                              type="button"
                              className="nav-icon-picker-btn"
                              title="Change collection icon"
                              aria-label={`Change icon for ${col.name}`}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                iconPickerOpenRef.current = true;
                              }}
                              onClick={(e) => {
                                e.stopPropagation();
                                const rowEl = e.currentTarget.closest('.nav-row') || e.currentTarget;
                                openIconPicker({
                                  currentIcon: col.icon,
                                  anchorRect: rowEl.getBoundingClientRect(),
                                  triggerEl: e.currentTarget,
                                  label: `Choose icon for ${col.name}`,
                                  onSelect: (iconId) => handleChangeCollectionIcon(col, iconId),
                                });
                              }}
                            >
                              <PhIcon name={col.icon} size={17} />
                            </button>
                            <input
                              ref={renameColInputRef}
                              type="text"
                              className="nav-rename-input"
                              value={renameDraft}
                              autoFocus
                              onFocus={(e) => e.currentTarget.select()}
                              aria-label={`Rename ${col.name}`}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitRenameCollection(col);
                                } else if (e.key === 'Escape') {
                                  setRenamingCollectionId(null);
                                  setRenameDraft('');
                                }
                              }}
                              onBlur={() => commitRenameCollection(col)}
                            />
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="nav-row-main pressable"
                            aria-expanded={hasChildren ? isOpen : undefined}
                            onClick={() => {
                              if (hasChildren) toggleGroup(col.name);
                              selectFolder(col.name);
                            }}
                          >
                            {hasChildren && (
                              <span className={`tree-caret ${isOpen ? 'is-open' : ''}`} aria-hidden="true">
                                <PhIcon name="caret-right-fill" size={11} />
                              </span>
                            )}
                            <PhIcon name={col.icon} size={17} />
                            <span className="nav-label" style={hasChildren && isOpen ? { fontWeight: 600 } : undefined}>
                              {col.name}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="nav-add-sub pressable"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAddingRootCollection(false);
                            setSubCollectionDraft('');
                            setSubCollectionIcon('cube');
                            setExpandedGroups((prev) => ({ ...prev, [col.name]: true }));
                            setAddingSubParent(col.name);
                          }}
                          title={`Add sub-collection to ${col.name}`}
                          aria-label={`Add sub-collection to ${col.name}`}
                        >
                          <PhIcon name="plus" size={12} />
                        </button>
                      </div>

                      {hasChildren && (
                        <div className={`tree-collapse ${isOpen ? 'is-open' : ''}`} aria-hidden={!isOpen}>
                          <div className="tree-collapse-inner">
                            <div className="tree-branch">
                              <div className="tree-guide" />
                              <div className="tree-children">
                                {allChildren.map((child) => {
                                  const isChildRenaming = renamingCollectionId === child.id;
                                  if (isChildRenaming) {
                                    return (
                                      <div key={child.id} className="nav-row is-editing">
                                        <button
                                          type="button"
                                          className="nav-icon-picker-btn"
                                          title="Change collection icon"
                                          aria-label={`Change icon for ${child.name}`}
                                          onMouseDown={(e) => {
                                            e.preventDefault();
                                            iconPickerOpenRef.current = true;
                                          }}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            const rowEl = e.currentTarget.closest('.nav-row') || e.currentTarget;
                                            openIconPicker({
                                              currentIcon: child.icon,
                                              anchorRect: rowEl.getBoundingClientRect(),
                                              triggerEl: e.currentTarget,
                                              label: `Choose icon for ${child.name}`,
                                              onSelect: (iconId) => handleChangeCollectionIcon(child, iconId),
                                            });
                                          }}
                                        >
                                          <PhIcon name={child.icon} size={17} />
                                        </button>
                                        <input
                                          ref={renameColInputRef}
                                          type="text"
                                          className="nav-rename-input"
                                          value={renameDraft}
                                          autoFocus
                                          onFocus={(e) => e.currentTarget.select()}
                                          aria-label={`Rename ${child.name}`}
                                          onChange={(e) => setRenameDraft(e.target.value)}
                                          onKeyDown={(e) => {
                                            e.stopPropagation();
                                            if (e.key === 'Enter') {
                                              e.preventDefault();
                                              commitRenameCollection(child);
                                            } else if (e.key === 'Escape') {
                                              setRenamingCollectionId(null);
                                              setRenameDraft('');
                                            }
                                          }}
                                          onBlur={() => commitRenameCollection(child)}
                                        />
                                      </div>
                                    );
                                  }
                                  return (
                                    <button
                                      key={child.id}
                                      type="button"
                                      draggable
                                      className={`nav-row pressable ${activeFolder === child.name ? 'is-active' : ''} ${dropTargetId === child.id ? 'is-drop-target' : ''}`}
                                      onClick={() => selectFolder(child.name)}
                                      onContextMenu={(e) => openCollectionContextMenu(e, child)}
                                      onDragStart={(e) => {
                                        setDraggedCollectionId(child.id);
                                        e.dataTransfer.setData(COLLECTION_DRAG_MIME, child.id);
                                        e.dataTransfer.effectAllowed = 'move';
                                      }}
                                      onDragEnd={() => {
                                        setDraggedCollectionId(null);
                                        setDropTargetId(null);
                                      }}
                                      onDragOver={(e) => {
                                        if (
                                          e.dataTransfer.types.includes(ASSET_DRAG_MIME) ||
                                          e.dataTransfer.types.includes(COLLECTION_DRAG_MIME)
                                        ) {
                                          e.preventDefault();
                                          setDropTargetId(child.id);
                                        }
                                      }}
                                      onDragLeave={() => {
                                        if (dropTargetId === child.id) setDropTargetId(null);
                                      }}
                                      onDrop={(e) => handleAssetDropOnTarget(e, child.name)}
                                    >
                                      <PhIcon name={child.icon} size={17} />
                                      <span className="nav-label">{child.name}</span>
                                      <span className="nav-count">{folderCount(child.name)}</span>
                                    </button>
                                  );
                                })}
                                {isAddingChildHere && (
                                  <div className="nav-row is-editing">
                                    <button
                                      type="button"
                                      className="nav-icon-picker-btn"
                                      title="Choose Lucide icon"
                                      aria-label={`Choose icon for new sub-collection under ${col.name}`}
                                      onMouseDown={(e) => {
                                        e.preventDefault();
                                        iconPickerOpenRef.current = true;
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const rowEl = e.currentTarget.closest('.nav-row') || e.currentTarget;
                                        openIconPicker({
                                          currentIcon: subCollectionIcon,
                                          anchorRect: rowEl.getBoundingClientRect(),
                                          triggerEl: e.currentTarget,
                                          label: 'Choose sub-collection icon',
                                          onSelect: (iconId) => setSubCollectionIcon(iconId),
                                        });
                                      }}
                                    >
                                      <PhIcon name={subCollectionIcon} size={17} />
                                    </button>
                                    <input
                                      ref={subColInputRef}
                                      type="text"
                                      className="nav-rename-input"
                                      value={subCollectionDraft}
                                      autoFocus
                                      placeholder="Sub-collection name..."
                                      aria-label={`New sub-collection under ${col.name}`}
                                      onChange={(e) => setSubCollectionDraft(e.target.value)}
                                      onKeyDown={(e) => {
                                        e.stopPropagation();
                                        if (e.key === 'Enter') {
                                          e.preventDefault();
                                          commitNewSubCollection(col.name);
                                        } else if (e.key === 'Escape') {
                                          setAddingSubParent(null);
                                          setSubCollectionDraft('');
                                          setSubCollectionIcon('cube');
                                        }
                                      }}
                                      onBlur={() => commitNewSubCollection(col.name)}
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </React.Fragment>
                  );
                })}

                {addingRootCollection && (
                  <div className="nav-row is-editing">
                    <button
                      type="button"
                      className="nav-icon-picker-btn"
                      title="Choose Lucide icon"
                      aria-label="Choose icon for new collection"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        iconPickerOpenRef.current = true;
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        const rowEl = e.currentTarget.closest('.nav-row') || e.currentTarget;
                        openIconPicker({
                          currentIcon: rootCollectionIcon,
                          anchorRect: rowEl.getBoundingClientRect(),
                          triggerEl: e.currentTarget,
                          label: 'Choose collection icon',
                          onSelect: (iconId) => setRootCollectionIcon(iconId),
                        });
                      }}
                    >
                      <PhIcon name={rootCollectionIcon} size={17} />
                    </button>
                    <input
                      ref={rootColInputRef}
                      type="text"
                      className="nav-rename-input"
                      value={rootCollectionDraft}
                      autoFocus
                      placeholder="Collection name..."
                      aria-label="New collection name"
                      onChange={(e) => setRootCollectionDraft(e.target.value)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitNewRootCollection();
                        } else if (e.key === 'Escape') {
                          setAddingRootCollection(false);
                          setRootCollectionDraft('');
                          setRootCollectionIcon('folder');
                        }
                      }}
                      onBlur={commitNewRootCollection}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
          <div className={`sidebar-fade-top ${sidebarScrollFade.top ? 'is-visible' : ''}`} aria-hidden="true" />
          <div className={`sidebar-fade-bottom ${sidebarScrollFade.bottom ? 'is-visible' : ''}`} aria-hidden="true" />
          </div>

          <div className="sidebar-footer">
            <button
              className="sync-status pressable"
              onClick={() => setVaultSheetOpen(true)}
              aria-label="Vault sync settings"
            >
              <span className="sync-left">
                <PhIcon name="cloud-check" size={16} />
                <span>{sync.isGoogleDrive ? 'Google Drive' : profile.workspaceName}</span>
              </span>
              <span className="sync-time">Synced {sync.lastSyncedLabel.replace(/\s*ago$/i, '')}</span>
            </button>
          </div>
          </div>
        </aside>

        {/* CENTER GALLERY CANVAS */}
        <main
          className="gallery-pane"
          aria-label="Asset gallery"
          data-sharp-corners={cardRadius === 0 ? 'true' : undefined}
          style={
            {
              '--grid-gap': `${gridGap}px`,
              '--grid-card-radius': `${cardRadius}px`,
            } as React.CSSProperties
          }
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes(ASSET_DRAG_MIME) ||
              e.dataTransfer.types.includes(COLLECTION_DRAG_MIME)
            ) {
              return;
            }
            if (
              e.dataTransfer.types.includes('Files') ||
              e.dataTransfer.types.includes('text/uri-list') ||
              e.dataTransfer.types.includes('text/html')
            ) {
              e.preventDefault();
              setDragOver(true);
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDragOver(false);
          }}
          onDrop={(e) => {
            if (
              e.dataTransfer.types.includes(ASSET_DRAG_MIME) ||
              e.dataTransfer.types.includes(COLLECTION_DRAG_MIME)
            ) {
              return;
            }
            e.preventDefault();
            setDragOver(false);
            const droppedFiles = Array.from(e.dataTransfer.files || []).filter(
              (f) => f.type.startsWith('image/') || f.type.startsWith('video/')
            );
            if (droppedFiles.length > 0) {
              handleCaptureFiles(droppedFiles);
              return;
            }
            const uriList = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '';
            const urls = extractUrlsFromText(uriList);
            if (urls.length > 0) {
              handleCaptureUrls(urls);
              return;
            }
            const html = e.dataTransfer.getData('text/html');
            const htmlUrl = html ? extractUrlFromHtml(html) : null;
            if (htmlUrl) handleCaptureUrls([htmlUrl]);
          }}
        >
          <div className="scroll-edge-top" aria-hidden="true" />
          <div
            className={`inline-search-scrim ${cmdkOpen ? 'is-open' : ''}`}
            onClick={() => setCmdkOpen(false)}
            aria-hidden={!cmdkOpen}
          />

          <header className={`floating-toolbar ${cmdkOpen ? 'is-search-open' : ''}`} data-tauri-drag-region>
            <div className="toolbar-left">
              {sidebarCollapsed && (
                <div className="glass-capsule sidebar-reopen-capsule">
                  <button
                    className="capsule-btn pressable"
                    onClick={() => setSidebarCollapsed(false)}
                    title="Show Sidebar (⌘\)"
                    aria-label="Show sidebar"
                  >
                    <PhIcon name="sidebar-simple" size={15} />
                  </button>
                </div>
              )}
              <div className="toolbar-heading-wrap">
                <h1 className="toolbar-title">{activeFolder}</h1>
                <span className="toolbar-count">{filteredAssets.length}</span>
              </div>

              {colorFilterHex && (
                <button
                  className="active-filter-pill pressable"
                  onClick={() => setColorFilterHex(null)}
                  title="Clear color filter"
                  aria-label={`Clear color filter ${colorFilterHex}`}
                >
                  <span className="cmdk-color-dot" style={{ background: colorFilterHex }} />
                  <span>{colorFilterHex}</span>
                  <PhIcon name="x" size={9} />
                </button>
              )}

              {activeFolder === 'Trash' && trashedTotal > 0 && (
                <button
                  className="active-filter-pill is-danger pressable"
                  onClick={requestEmptyTrash}
                  title="Permanently delete all items in Trash"
                >
                  <PhIcon name="trash" size={11} />
                  <span>Empty Trash</span>
                </button>
              )}
            </div>

            <InlineSearchBar
              open={cmdkOpen}
              query={searchQuery}
              assets={assets}
              activeFolder={activeFolder}
              recentViewedIds={recentViewedIds}
              activeColorHex={colorFilterHex}
              onOpenChange={(nextOpen) => {
                if (nextOpen) {
                  setProfileMenuOpen(false);
                  setAddMenuOpen(false);
                }
                setCmdkOpen(nextOpen);
              }}
              onQueryChange={setSearchQuery}
              onLaunchAsset={(id, rect) => {
                setCmdkOpen(false);
                openLightboxFor(id, rect);
              }}
              onFilterColor={(hex) => {
                handleFilterByColor(hex);
                setCmdkOpen(false);
              }}
              onClearRecentViewed={handleClearRecentViewed}
              onCopyFile={handleCopyFile}
            />

            <div className="toolbar-right">
              <ProfileMenu
                open={profileMenuOpen}
                addMenuOpen={addMenuOpen}
                sync={sync}
                profile={profile}
                totalAssets={folderCount('All Assets')}
                themeMode={themeMode}
                columns={columns}
                gridGap={gridGap}
                cardRadius={cardRadius}
                selectMode={selectMode || selectedIds.length > 0}
                colorFilterHex={colorFilterHex}
                onOpenChange={setProfileMenuOpen}
                onAddMenuOpenChange={setAddMenuOpen}
                onSelectAllAssets={() => selectFolder('All Assets')}
                onToggleSelectMode={() => {
                  setCardMenu(null);
                  setCardColMenu(null);
                  setBatchColTargetIds(null);
                  if (selectMode || selectedIds.length > 0) {
                    setSelectMode(false);
                    setSelectedIds([]);
                  } else {
                    setSelectMode(true);
                  }
                }}
                onOpenVaultSettings={() => setVaultSheetOpen(true)}
                onChooseFolder={handleChooseVaultFolder}
                onOpenAddUrl={() => setAddUrlOpen(true)}
                onPasteClipboard={handlePasteFromClipboardButton}
                onImportFiles={handleImportClick}
                onSetThemeMode={handleSetThemeMode}
                onSetColumns={changeColumnsWithFlip}
                onSetGridGap={handleSetGridGap}
                onSetCardRadius={handleSetCardRadius}
                onFilterColor={handleFilterByColor}
                onSyncNow={handleSyncNow}
              />
            </div>
          </header>

          <div
            className="gallery-scroll"
            ref={galleryScrollRef}
            onClick={(e) => {
              if (e.target === e.currentTarget && selectedIds.length > 0) {
                setSelectedIds([]);
              }
            }}
          >
            {filteredAssets.length === 0 ? (
              <div style={{ height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, color: 'var(--ink-muted)', paddingTop: 60 }}>
                <PhIcon name={activeFolder === 'Trash' ? 'trash' : 'magnifying-glass'} size={24} />
                <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                  {activeFolder === 'Trash'
                    ? 'Trash is empty'
                    : colorFilterHex
                      ? `No assets matching ${colorFilterHex}`
                      : activeTagFilter
                        ? `No assets tagged #${activeTagFilter}`
                        : `No assets in ${activeFolder}`}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {(searchQuery || colorFilterHex || activeTagFilter) && (
                    <button
                      className="cta-btn cta-secondary pressable"
                      style={{ flex: 'none', padding: '0 14px', height: 30 }}
                      onClick={() => {
                        setSearchQuery('');
                        setColorFilterHex(null);
                        setActiveTagFilter(null);
                      }}
                    >
                      Reset filters
                    </button>
                  )}
                  {activeFolder !== 'Trash' && (
                    <button className="cta-btn cta-primary pressable" style={{ flex: 'none', padding: '0 14px', height: 30 }} onClick={handleImportClick}>
                      Import files
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className={`masonry-grid ${selectMode || selectedIds.length > 0 ? 'is-select-mode' : ''}`}>
                {masonryColumns.map((col, ci) => (
                  <div className="masonry-col" key={ci}>
                    {col.map((asset) => {
                      const isDesignOnly = ['FIG', 'SKETCH', 'PAPER', 'PDF'].includes(asset.assetType);
                      const inSelectMode = selectMode || selectedIds.length > 0;
                      const isBatchSelected = selectedIds.includes(asset.id);
                      const isCardMenuOpen = cardMenu?.asset.id === asset.id || cardColMenu?.asset.id === asset.id;
                      const displayCollection = asset.folder || quickSaveFolder || 'Collection';
                      const isSavedToTarget = Boolean(asset.folder) && asset.folder === displayCollection;
                      return (
                        <article
                          key={asset.id}
                          className={`asset-card ${inSelectMode ? 'is-select-mode' : ''} ${isBatchSelected ? 'is-batch-selected' : ''} ${isCardMenuOpen ? 'is-menu-open' : ''}`}
                          data-asset-id={asset.id}
                          style={{ aspectRatio: getAssetAspectRatio(asset) }}
                          draggable
                          onDragStart={(e) => {
                            const idsToDrag =
                              selectedIds.length > 0 && selectedIds.includes(asset.id)
                                ? selectedIds
                                : [asset.id];
                            e.dataTransfer.setData(ASSET_DRAG_MIME, JSON.stringify(idsToDrag));
                            e.dataTransfer.effectAllowed = 'move';
                          }}
                          onDragEnd={() => setDropTargetId(null)}
                        >
                          <button
                            type="button"
                            className="card-open-hit"
                            aria-label={inSelectMode ? `${isBatchSelected ? 'Deselect' : 'Select'} ${asset.title}` : `Open ${asset.title}`}
                            aria-pressed={inSelectMode ? isBatchSelected : undefined}
                            onClick={(e) => handleCardClick(e, asset)}
                          >
                            {isDesignOnly ? (
                              <div className="design-file-placeholder">
                                <PhIcon name="bezier-curve" size={26} />
                                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>{asset.assetType}</span>
                              </div>
                            ) : (
                              <AssetMedia
                                src={resolveAssetSrc(asset)}
                                poster={asset.posterUrl}
                                alt={asset.title}
                                filename={asset.filename}
                                assetType={asset.assetType}
                                mode="card"
                                loading="eager"
                                onDimensionsDetected={(w, h, dur) => handleDimensionsDetected(asset.id, w, h, dur)}
                              />
                            )}
                          </button>

                          {inSelectMode && (
                            <span
                              className={`card-select-check ${isBatchSelected ? 'is-checked' : ''}`}
                              aria-hidden="true"
                            >
                              <PhIcon name="check" size={13} />
                            </span>
                          )}

                          {asset.duration ? (
                            <div className="card-top-badge">
                              <PhIcon name="play-fill" size={8} />
                              <span>{asset.duration}</span>
                            </div>
                          ) : null}

                          <div className="card-top-bar">
                            <button
                              type="button"
                              className={`card-col-pill ${cardColMenu?.asset.id === asset.id ? 'is-active' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCardMenu(null);
                                if (cardColMenu?.asset.id === asset.id) {
                                  setCardColMenu(null);
                                } else {
                                  setCardColMenu({
                                    asset,
                                    anchorRect: e.currentTarget.getBoundingClientRect(),
                                    triggerEl: e.currentTarget.parentElement || e.currentTarget,
                                  });
                                }
                              }}
                              title="Choose collection"
                              aria-label={`Choose collection for ${asset.title}`}
                              aria-haspopup="dialog"
                              aria-expanded={cardColMenu?.asset.id === asset.id}
                            >
                              <span className="card-col-pill-label">{displayCollection}</span>
                              <CosmosChevron open={cardColMenu?.asset.id === asset.id} size={15} />
                            </button>
                            <button
                              type="button"
                              className={`card-save-pill ${isSavedToTarget ? 'is-saved' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCardMenu(null);
                                if (!asset.folder) {
                                  const target = quickSaveFolder || collections[0]?.name || '';
                                  if (target) handleMoveAssets([asset.id], target);
                                } else if (cardColMenu?.asset.id === asset.id) {
                                  setCardColMenu(null);
                                } else {
                                  const bar = e.currentTarget.parentElement;
                                  const colBtn = bar?.querySelector<HTMLElement>('.card-col-pill');
                                  setCardColMenu({
                                    asset,
                                    anchorRect: (colBtn || e.currentTarget).getBoundingClientRect(),
                                    triggerEl: bar || e.currentTarget,
                                  });
                                }
                              }}
                              aria-label={isSavedToTarget ? `Saved in ${asset.folder}` : `Save ${asset.title} to ${displayCollection}`}
                            >
                              {isSavedToTarget ? 'Saved' : 'Save'}
                            </button>
                          </div>

                          <div className="card-hover-actions">
                            <button
                              type="button"
                              className={`card-action-circle ${asset.bookmarked ? 'is-bookmarked' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                const next = !asset.bookmarked;
                                handleUpdateAsset(asset.id, { bookmarked: next });
                                showToast(
                                  next ? 'Saved to Bookmarks' : 'Removed from Bookmarks',
                                  next ? 'heart-fill' : 'heart'
                                );
                              }}
                              title={asset.bookmarked ? 'Remove Bookmark' : 'Bookmark'}
                              aria-label={asset.bookmarked ? `Unlike ${asset.title}` : `Like ${asset.title}`}
                              aria-pressed={asset.bookmarked}
                            >
                              <CosmosHeart liked={asset.bookmarked} size={19} />
                            </button>
                            <button
                              type="button"
                              className={`card-action-circle ${cardMenu?.asset.id === asset.id ? 'is-active' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCardColMenu(null);
                                if (cardMenu?.asset.id === asset.id) {
                                  setCardMenu(null);
                                } else {
                                  setCardMenu({
                                    asset,
                                    anchorRect: e.currentTarget.getBoundingClientRect(),
                                    triggerEl: e.currentTarget,
                                  });
                                }
                              }}
                              title="More actions"
                              aria-label={`More actions for ${asset.title}`}
                              aria-haspopup="menu"
                              aria-expanded={cardMenu?.asset.id === asset.id}
                            >
                              <PhIcon name="dots-three" size={16} />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          {(selectMode || selectedIds.length > 0) && (() => {
            const selectedAssetsList = selectedIds
              .map((id) => assets.find((a) => a.id === id))
              .filter((a): a is Asset => Boolean(a));
            const previewThumbs = selectedAssetsList.slice(-3);
            const allSelected =
              filteredAssets.length > 0 && selectedIds.length === filteredAssets.length;
            const hasSelection = selectedIds.length > 0;
            const isBatchColOpen = Boolean(batchColTargetIds && cardColMenu);
            return (
              <div className="savee-selection-bar" role="toolbar" aria-label="Multi-select actions">
                <div className="savee-bar-left">
                  {previewThumbs.length > 0 ? (
                    <div className="savee-bar-thumbs" aria-hidden="true">
                      {previewThumbs.map((item, idx) => (
                        <span
                          key={item.id}
                          className="savee-bar-thumb"
                          style={{
                            zIndex: idx + 1,
                            transform:
                              previewThumbs.length === 1
                                ? 'none'
                                : idx === 0
                                  ? 'rotate(-6deg)'
                                  : idx === 1
                                    ? 'rotate(0deg)'
                                    : 'rotate(5deg)',
                          }}
                        >
                          <AssetMedia
                            src={resolveAssetSrc(item)}
                            poster={item.posterUrl}
                            alt=""
                            assetType={item.assetType}
                            mode="thumb"
                          />
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="savee-bar-cursor-badge" aria-hidden="true">
                      <PhIcon name="mouse-pointer-2" size={15} />
                    </span>
                  )}
                  <span className="savee-bar-count">
                    {hasSelection ? `${selectedIds.length} selected` : 'Select items'}
                  </span>
                  {filteredAssets.length > 0 && (
                    <button
                      type="button"
                      className="savee-bar-text-btn"
                      onClick={() => {
                        if (allSelected) {
                          setSelectedIds([]);
                        } else {
                          setSelectedIds(filteredAssets.map((a) => a.id));
                        }
                      }}
                    >
                      {allSelected ? 'Clear' : 'Select all'}
                    </button>
                  )}
                </div>

                <div className="savee-bar-actions">
                  <button
                    type="button"
                    className={`savee-bar-pill ${isBatchColOpen ? 'is-active' : ''}`}
                    disabled={!hasSelection}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!hasSelection) return;
                      if (isBatchColOpen) {
                        setCardColMenu(null);
                        setBatchColTargetIds(null);
                        return;
                      }
                      const lead = selectedAssetsList[0];
                      if (!lead) return;
                      setBatchColTargetIds([...selectedIds]);
                      setCardColMenu({
                        asset: { ...lead, folder: '' },
                        anchorRect: e.currentTarget.getBoundingClientRect(),
                        triggerEl: e.currentTarget,
                      });
                    }}
                    aria-haspopup="dialog"
                    aria-expanded={isBatchColOpen}
                  >
                    <PhIcon name="folder" size={15} />
                    <span>Add to collection</span>
                    <CosmosChevron open={isBatchColOpen} size={14} />
                  </button>

                  {activeFolder === 'Trash' ? (
                    <>
                      <button
                        type="button"
                        className="savee-bar-pill"
                        disabled={!hasSelection}
                        onClick={() => {
                          handleTrashAssets(selectedIds, false);
                          setSelectMode(false);
                        }}
                      >
                        <PhIcon name="arrow-counter-clockwise" size={15} />
                        <span>Restore</span>
                      </button>
                      <button
                        type="button"
                        className="savee-bar-pill is-danger"
                        disabled={!hasSelection}
                        onClick={() => requestDeletePermanently(selectedIds)}
                      >
                        <PhIcon name="trash" size={15} />
                        <span>Delete</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="savee-bar-pill"
                        disabled={!hasSelection}
                        onClick={() => {
                          if (!hasSelection) return;
                          if (inTauri && selectedAssetsList[0]) {
                            handleRevealFinder(selectedAssetsList[0]);
                          } else {
                            selectedAssetsList.forEach((item, idx) => {
                              window.setTimeout(() => triggerAssetDownload(item), idx * 140);
                            });
                            showToast(
                              selectedAssetsList.length === 1
                                ? `Downloading ${selectedAssetsList[0].filename}`
                                : `Downloading ${selectedAssetsList.length} assets`,
                              'download-simple'
                            );
                          }
                        }}
                      >
                        <PhIcon name="download-simple" size={15} />
                        <span>Download</span>
                      </button>
                      <button
                        type="button"
                        className="savee-bar-icon-btn"
                        disabled={!hasSelection}
                        onClick={() => {
                          handleTrashAssets(selectedIds, true);
                          setSelectMode(false);
                        }}
                        title="Move selected to Trash (⌫)"
                        aria-label="Move selected assets to Trash"
                      >
                        <PhIcon name="trash" size={15} />
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    className="savee-bar-close"
                    onClick={() => {
                      setSelectedIds([]);
                      setSelectMode(false);
                      setBatchColTargetIds(null);
                      setCardColMenu(null);
                    }}
                    title="Exit multi-select (Esc)"
                    aria-label="Exit multi-select"
                  >
                    <PhIcon name="x" size={16} />
                  </button>
                </div>
              </div>
            );
          })()}

          {dragOver && (
            <div className="drop-overlay">
              <PhIcon name="cloud-check" size={32} />
              <div style={{ fontSize: 15, fontWeight: 600 }}>
                Drop files to import into {isNonCollectionView(activeFolder) ? 'Uncategorized' : activeFolder}
              </div>
              <div style={{ fontSize: 12, color: '#A1A1AA' }}>Images, Videos, SVGs, Figma &amp; Design files</div>
            </div>
          )}
        </main>

        {/* RIGHT TRANSLUCENT GROUPED INSPECTOR (COLLAPSED BY DEFAULT, ⌘I TO TOGGLE) */}
        <aside className={`inspector ${inspectorCollapsed ? 'is-collapsed' : ''}`} aria-label="Asset inspector" aria-hidden={inspectorCollapsed}>
          {selectedAsset && (
            <>
              <div className="inspector-scroll">
                <div className="inspector-header">
                  <span className="overline">Inspector</span>
                  <div className="inspector-header-actions">
                    <button
                      className="icon-btn-sm pressable"
                      onClick={() => {
                        const cardEl = document.querySelector(`.asset-card[data-asset-id="${selectedAsset.id}"]`);
                        openLightboxFor(selectedAsset.id, cardEl ? cardEl.getBoundingClientRect() : null);
                      }}
                      title="Open in Fluid Lightbox (Space)"
                      aria-label="Open in Fluid Lightbox"
                    >
                      <PhIcon name="corners-out" size={14} />
                    </button>
                    <button
                      className="icon-btn-sm pressable"
                      onClick={() => setInspectorCollapsed(true)}
                      title="Collapse Inspector (⌘I)"
                      aria-label="Collapse Inspector"
                    >
                      <PhIcon name="x" size={13} />
                    </button>
                  </div>
                </div>

                <div className="inset-group">
                  <div className="palette-row">
                    <div className="swatch-dots">
                      {selectedAsset.colors.map((hex) => (
                        <button
                          key={hex}
                          className={`swatch-dot pressable ${hex === activeHex ? 'is-active' : ''}`}
                          style={{ background: hex }}
                          onClick={() => {
                            setActiveSwatchHex(hex);
                            handleCopyHex(hex);
                          }}
                          title={`Copy ${hex}`}
                          aria-label={`Copy color ${hex}`}
                        />
                      ))}
                    </div>
                    <button
                      className="hex-copy-pill pressable"
                      onClick={() => handleCopyHex(activeHex)}
                      title={`Copy ${activeHex}`}
                      aria-label={`Copy hex ${activeHex}`}
                    >
                      <span>{activeHex}</span>
                      <PhIcon name="copy" size={10} />
                    </button>
                  </div>
                </div>

                <div className="inset-group">
                  <input
                    type="text"
                    className="inspector-title-input"
                    value={selectedAsset.title}
                    onChange={(e) => handleUpdateAsset(selectedAsset.id, { title: e.target.value })}
                    aria-label="Asset title"
                  />
                  <textarea
                    ref={notesRef}
                    className="inspector-notes-input"
                    value={selectedAsset.notes}
                    rows={2}
                    placeholder="Add notes..."
                    onChange={(e) => handleUpdateAsset(selectedAsset.id, { notes: e.target.value })}
                    aria-label="Asset notes"
                  />
                </div>

                <div className="inset-group">
                  <div className="spec-row">
                    <span className="overline">Collection</span>
                    <CollectionPicker
                      value={selectedAsset.folder || ''}
                      collections={collections}
                      onChange={(folder) => handleMoveAssets([selectedAsset.id], folder)}
                      ariaLabel="Move asset to collection"
                    />
                  </div>
                </div>

                <div className="inset-group">
                  <div className="spec-row">
                    <span className="spec-key">Bookmark</span>
                    <button
                      type="button"
                      className={`bookmark-toggle-pill pressable ${selectedAsset.bookmarked ? 'is-bookmarked' : ''}`}
                      onClick={() => {
                        const next = !selectedAsset.bookmarked;
                        handleUpdateAsset(selectedAsset.id, { bookmarked: next });
                        showToast(
                          next ? 'Saved to Bookmarks' : 'Removed from Bookmarks',
                          next ? 'heart-fill' : 'heart'
                        );
                      }}
                      aria-pressed={selectedAsset.bookmarked}
                      aria-label={selectedAsset.bookmarked ? 'Remove from Bookmarks' : 'Save to Bookmarks'}
                    >
                      <CosmosHeart liked={selectedAsset.bookmarked} size={14} />
                      <span>{selectedAsset.bookmarked ? 'Saved' : 'Save'}</span>
                    </button>
                  </div>
                  <div className="spec-row">
                    <span className="spec-key">Dimensions</span>
                    <span className="spec-val">{selectedAsset.dimensions}</span>
                  </div>
                  <div className="spec-row">
                    <span className="spec-key">File Size</span>
                    <span className="spec-val">{selectedAsset.size} · {selectedAsset.assetType}</span>
                  </div>
                  <div className="spec-row">
                    <span className="spec-key">Imported</span>
                    <span className="spec-val">{selectedAsset.imported}</span>
                  </div>
                  <div className="spec-row">
                    <span className="spec-key">Storage</span>
                    <span className="spec-val spec-val-strong">
                      <PhIcon name="cloud-check" size={12} />
                      <span>{sync.isGoogleDrive ? 'Google Drive' : 'Local Vault'}</span>
                    </span>
                  </div>
                  {/^https?:\/\//i.test(selectedAsset.url) && (
                    <div className="spec-row">
                      <span className="spec-key">Source</span>
                      <a
                        href={selectedAsset.url}
                        target="_blank"
                        rel="noreferrer"
                        className="source-link-val"
                        title={selectedAsset.url}
                      >
                        <span>{selectedAsset.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}</span>
                        <PhIcon name="arrow-up-right" size={10} />
                      </a>
                    </div>
                  )}
                </div>
              </div>

              <div className="inspector-footer">
                {selectedAsset.trashed ? (
                  <>
                    <button
                      className="cta-btn cta-danger-subtle pressable"
                      onClick={() => requestDeletePermanently([selectedAsset.id])}
                    >
                      <PhIcon name="trash" size={13} />
                      <span>Delete Permanently</span>
                    </button>
                    <button
                      className="cta-btn cta-primary pressable"
                      onClick={() => handleTrashAssets([selectedAsset.id], false)}
                    >
                      <PhIcon name="arrow-counter-clockwise" size={13} />
                      <span>Restore</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button className="cta-btn cta-secondary pressable" onClick={() => handleCopyFile(selectedAsset)}>
                      <PhIcon name="copy" size={13} />
                      <span>Copy File</span>
                    </button>
                    <button className="cta-btn cta-primary pressable" onClick={() => handleOpenAsset(selectedAsset)}>
                      <PhIcon name="arrow-square-out" size={13} />
                      <span>Open</span>
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      {/* CARD COLLECTION PICKER POPOVER (COSMOS-STYLE SAVE TO COLLECTION) */}
      <CardCollectionMenu
        menu={cardColMenu}
        collections={collections}
        assets={assets}
        onSelectCollection={(asset, folder) => {
          if (folder) setQuickSaveFolder(folder);
          const targetIds = batchColTargetIds && batchColTargetIds.length > 0 ? batchColTargetIds : [asset.id];
          handleMoveAssets(targetIds, folder);
          if (batchColTargetIds) {
            setBatchColTargetIds(null);
            setSelectedIds([]);
            setSelectMode(false);
          }
        }}
        onCreateCollectionAndAssign={async (asset, name) => {
          try {
            const existing = collections.find((c) => c.name.toLowerCase() === name.toLowerCase());
            const targetName = existing ? existing.name : (await vaultApi.createCollection(name, null, 'folder')).name;
            if (!existing) {
              const created = { id: targetName, name: targetName, parent: null, icon: 'folder', sortOrder: collections.length + 1 };
              setCollections((prev) => [...prev.filter((c) => c.id !== created.id), created]);
            }
            setQuickSaveFolder(targetName);
            const targetIds = batchColTargetIds && batchColTargetIds.length > 0 ? batchColTargetIds : [asset.id];
            await handleMoveAssets(targetIds, targetName);
            if (batchColTargetIds) {
              setBatchColTargetIds(null);
              setSelectedIds([]);
              setSelectMode(false);
            }
          } catch {
            showToast('Failed to create collection', 'x', { isError: true });
          }
        }}
        onClose={() => {
          setCardColMenu(null);
          setBatchColTargetIds(null);
        }}
      />

      {/* CARD THREE-DOTS ACTION POPOVER (COSMOS-STYLE) */}
      <CardActionMenu
        menu={cardMenu}
        onClose={() => setCardMenu(null)}
        onCopyFile={handleCopyFile}
        onDownload={(asset) => {
          if (inTauri) {
            handleRevealFinder(asset);
          } else {
            triggerAssetDownload(asset);
            showToast(`Downloading ${asset.filename}`, 'download-simple');
          }
        }}
        onInspect={(asset) => {
          setSelectedId(asset.id);
          if (asset.colors[0]) setActiveSwatchHex(asset.colors[0]);
          if (lightboxOpen) {
            setLightboxInfoOpen(true);
          } else {
            setInspectorCollapsed(false);
          }
        }}
        onMoveToTrash={(asset) => handleTrashAssets([asset.id], true)}
        onRestore={(asset) => handleTrashAssets([asset.id], false)}
        onDeletePermanently={(asset) => requestDeletePermanently([asset.id])}
      />

      {/* SIDEBAR COLLECTION CONTEXT MENU */}
      {collectionMenu && (
        <div
          className="collection-context-menu"
          style={{ left: collectionMenu.x, top: collectionMenu.y }}
          role="menu"
          aria-label={`Actions for ${collectionMenu.col.name}`}
        >
          <button className="context-menu-item" role="menuitem" onClick={() => startRenamingCollection(collectionMenu.col)}>
            <PhIcon name="pencil-simple" size={13} />
            <span>Rename</span>
          </button>
          <button
            className="context-menu-item"
            role="menuitem"
            onClick={() => {
              const targetCol = collectionMenu.col;
              const anchorRect = collectionMenu.rowRect;
              setCollectionMenu(null);
              openIconPicker({
                currentIcon: targetCol.icon,
                anchorRect,
                label: `Choose icon for ${targetCol.name}`,
                onSelect: (iconId) => handleChangeCollectionIcon(targetCol, iconId),
              });
            }}
          >
            <PhIcon name="shapes" size={13} />
            <span>Change Icon</span>
          </button>
          {!collectionMenu.col.parent && (
            <button
              className="context-menu-item"
              role="menuitem"
              onClick={() => {
                const parentName = collectionMenu.col.name;
                setCollectionMenu(null);
                setExpandedGroups((prev) => ({ ...prev, [parentName]: true }));
                setSubCollectionDraft('');
                setSubCollectionIcon('cube');
                setAddingSubParent(parentName);
              }}
            >
              <PhIcon name="plus" size={13} />
              <span>Add Sub-collection</span>
            </button>
          )}
          <div className="group-hairline" style={{ margin: '3px 0' }} />
          <button
            className="context-menu-item is-danger"
            role="menuitem"
            onClick={() => requestDeleteCollection(collectionMenu.col)}
          >
            <PhIcon name="trash" size={13} />
            <span>Delete Collection</span>
          </button>
        </div>
      )}

      {/* LUCIDE COLLECTION ICON PICKER POPOVER */}
      <CollectionIconPicker picker={iconPicker} onClose={closeIconPicker} />

      {/* DESTRUCTIVE CONFIRMATION MODAL */}
      {confirmState && <ConfirmDialog {...confirmState} />}

      {/* SAVEE & COSMOS FULL-BLEED LIGHTBOX (BOARDS 13 / 14 / 15) */}
      {lightboxOpen && selectedAsset && (
        <FluidLightbox
          asset={selectedAsset}
          assets={filteredAssets}
          allAssets={assets}
          quickSaveFolder={quickSaveFolder}
          isGoogleDrive={sync.isGoogleDrive}
          infoOpen={lightboxInfoOpen}
          isCollectionMenuOpen={cardColMenu?.asset.id === selectedAsset.id}
          isActionMenuOpen={cardMenu?.asset.id === selectedAsset.id}
          onInfoOpenChange={setLightboxInfoOpen}
          onClose={() => {
            setLightboxOpen(false);
            setLightboxInfoOpen(false);
            setLightboxSourceRect(null);
            setCardColMenu(null);
            setCardMenu(null);
          }}
          onSelectAsset={(id) => {
            setSelectedId(id);
            const hit = assets.find((a) => a.id === id);
            if (hit?.colors[0]) setActiveSwatchHex(hit.colors[0]);
          }}
          onStep={(delta) => stepAsset(delta)}
          onToggleBookmark={() => {
            const next = !selectedAsset.bookmarked;
            handleUpdateAsset(selectedAsset.id, { bookmarked: next });
            showToast(
              next ? 'Saved to Bookmarks' : 'Removed from Bookmarks',
              next ? 'heart-fill' : 'heart'
            );
          }}
          onOpenCollectionMenu={(asset, rect, triggerEl) => {
            setCardMenu(null);
            if (cardColMenu?.asset.id === asset.id) {
              setCardColMenu(null);
            } else {
              setCardColMenu({ asset, anchorRect: rect, triggerEl });
            }
          }}
          onQuickSave={(asset, rect, triggerEl) => {
            setCardMenu(null);
            if (!asset.folder) {
              const target = quickSaveFolder || collections[0]?.name || '';
              if (target) handleMoveAssets([asset.id], target);
            } else if (cardColMenu?.asset.id === asset.id) {
              setCardColMenu(null);
            } else {
              setCardColMenu({ asset, anchorRect: rect, triggerEl });
            }
          }}
          onOpenActionMenu={(asset, rect, triggerEl) => {
            setCardColMenu(null);
            if (cardMenu?.asset.id === asset.id) {
              setCardMenu(null);
            } else {
              setCardMenu({ asset, anchorRect: rect, triggerEl });
            }
          }}
          onRestore={() => {
            handleTrashAssets([selectedAsset.id], false);
            setLightboxOpen(false);
            applyParentDepth(0);
          }}
          onDeletePermanently={() => requestDeletePermanently([selectedAsset.id])}
          onCopyHex={handleCopyHex}
          onCopyText={(text, label) => {
            navigator.clipboard?.writeText(text).then(
              () => showToast(`Copied ${label}`, 'copy'),
              () => showToast(`Failed to copy ${label}`, 'x', { isError: true })
            );
          }}
          onCopyFile={handleCopyFile}
          onDownload={(asset) => {
            if (inTauri) {
              handleRevealFinder(asset);
            } else {
              triggerAssetDownload(asset);
              showToast(`Downloading ${asset.filename}`, 'download-simple');
            }
          }}
          onDimensionsDetected={handleDimensionsDetected}
          onParentDepth={applyParentDepth}
        />
      )}

      {/* CAPTURE FROM URL MODAL (⇧⌘U) */}
      {addUrlOpen && (
        <AddUrlModal
          collections={collections}
          defaultFolder={isNonCollectionView(activeFolder) ? '' : activeFolder}
          onCapture={(urls, folder, tags) => handleCaptureUrls(urls, folder, tags)}
          onClose={() => setAddUrlOpen(false)}
        />
      )}

      {/* HIDDEN LOCAL FILE INPUT (BROWSER PREVIEW UPLOAD FALLBACK) */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,video/*,.svg,.fig,.sketch,.pdf"
        style={{ display: 'none' }}
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = '';
          if (files.length > 0) handleCaptureFiles(files);
        }}
      />

      {/* GOOGLE DRIVE / VAULT CONFIGURATION SHEET */}
      {vaultSheetOpen && (
        <VaultSheet
          sync={sync}
          profile={profile}
          onUpdateProfile={handleUpdateProfile}
          onClose={() => setVaultSheetOpen(false)}
          onSyncNow={() => {
            handleSyncNow();
            setVaultSheetOpen(false);
          }}
          onConnectDetectedDrive={async (path) => {
            try {
              const st = await vaultApi.switchVaultFolder(path);
              if (st) {
                setAssets(st.assets);
                setCollections(st.collections);
                setSync(st.sync);
                showToast('Connected to Google Drive Vault', 'cloud-check');
              } else {
                setSync((s) => ({ ...s, vaultPath: path, isGoogleDrive: true }));
                showToast('Vault path set to Google Drive', 'cloud-check');
              }
              setVaultSheetOpen(false);
            } catch {
              showToast('Could not switch to Google Drive folder', 'x', { isError: true });
            }
          }}
          onChooseCustomFolder={handleChooseVaultFolder}
        />
      )}

      {/* TOAST (TOP-CENTER CLEAR OF INSPECTOR CONTROLS + UNDO SUPPORT) */}
      {toast && (
        <div
          className="toast-root"
          aria-live="polite"
          onMouseEnter={() => {
            toastHoveredRef.current = true;
          }}
          onMouseLeave={() => {
            toastHoveredRef.current = false;
            scheduleToastDismiss(1200);
          }}
        >
          <div className={`kestrel-toast ${toast.isError ? 'is-error' : ''}`}>
            <PhIcon name={toast.icon} size={13} />
            <span>{toast.msg}</span>
            {toast.undo && (
              <button
                type="button"
                className="toast-undo-btn pressable"
                onClick={() => {
                  const fn = toast.undo;
                  setToast(null);
                  fn?.();
                }}
              >
                Undo
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
