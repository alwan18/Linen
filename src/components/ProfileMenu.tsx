import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PhIcon } from '../icons';
import type { SyncInfo } from '../types';
import type { WorkspaceProfile } from './VaultSheet';

export type ThemeMode = 'light' | 'dark' | 'system';
type PopoverPhase = 'closed' | 'mounting' | 'open' | 'closing';

const PROFILE_COLOR_SWATCHES = [
  { hex: '#0E0E10', label: 'Obsidian' },
  { hex: '#6DB8DF', label: 'Cerulean' },
  { hex: '#806A50', label: 'Warm Oak' },
  { hex: '#ABB9AD', label: 'Mineral Sage' },
  { hex: '#0E1D3E', label: 'Deep Cobalt' },
  { hex: '#E7E2DD', label: 'Warm Chalk' },
] as const;

const GRID_PRESETS = [
  { label: 'I', cols: 3, title: 'Large cards (3 columns)' },
  { label: 'II', cols: 4, title: 'Balanced grid (4 columns)' },
  { label: 'III', cols: 5, title: 'Compact grid (5 columns)' },
] as const;

interface ProfileMenuProps {
  open: boolean;
  addMenuOpen: boolean;
  sync: SyncInfo;
  profile: WorkspaceProfile;
  totalAssets: number;
  themeMode: ThemeMode;
  columns: number;
  colorFilterHex: string | null;
  onOpenChange: (open: boolean) => void;
  onAddMenuOpenChange: (open: boolean) => void;
  onSelectAllAssets: () => void;
  onOpenVaultSettings: () => void;
  onChooseFolder: () => void;
  onOpenAddUrl: () => void;
  onPasteClipboard: () => void;
  onImportFiles: () => void;
  onSetThemeMode: (mode: ThemeMode) => void;
  onSetColumns: (cols: number) => void;
  onFilterColor: (hex: string) => void;
  onSyncNow: () => void;
}

interface FollowState {
  y: number;
  h: number;
  visible: boolean;
  ready: boolean;
}

function useStageshowPopover(
  open: boolean,
  anchorElRef: React.RefObject<HTMLElement | null>,
  onResetHover: () => void
) {
  const [phase, setPhase] = useState<PopoverPhase>(open ? 'open' : 'closed');
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const phaseRef = useRef<PopoverPhase>(phase);
  phaseRef.current = phase;

  useLayoutEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    let closeTimer = 0;

    if (open) {
      if (anchorElRef.current) {
        setAnchorRect(anchorElRef.current.getBoundingClientRect());
      }
      onResetHover();

      // If retargeting mid-close, glide smoothly back to open without remounting
      if (phaseRef.current === 'closing' || phaseRef.current === 'open') {
        setPhase('open');
      } else {
        setPhase('mounting');
        raf1 = requestAnimationFrame(() => {
          raf2 = requestAnimationFrame(() => {
            setPhase('open');
          });
        });
      }
    } else if (phaseRef.current !== 'closed') {
      setPhase('closing');
      closeTimer = window.setTimeout(() => {
        setPhase('closed');
      }, 155);
    }

    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (closeTimer) window.clearTimeout(closeTimer);
    };
  }, [open, anchorElRef, onResetHover]);

  return {
    phase,
    mounted: phase !== 'closed',
    anchorRect,
    setAnchorRect,
  };
}

export function ProfileMenu({
  open,
  addMenuOpen,
  profile,
  totalAssets,
  themeMode,
  columns,
  colorFilterHex,
  onOpenChange,
  onAddMenuOpenChange,
  onSelectAllAssets,
  onOpenVaultSettings,
  onChooseFolder,
  onOpenAddUrl,
  onPasteClipboard,
  onImportFiles,
  onSetThemeMode,
  onSetColumns,
  onFilterColor,
  onSyncNow,
}: ProfileMenuProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);

  const [follow, setFollow] = useState<FollowState>({
    y: 0,
    h: 40,
    visible: false,
    ready: false,
  });

  const [addFollow, setAddFollow] = useState<FollowState>({
    y: 5,
    h: 40,
    visible: false,
    ready: false,
  });

  const resetProfileFollow = useMemo(
    () => () => setFollow((prev) => ({ ...prev, visible: false, ready: false })),
    []
  );
  const resetAddFollow = useMemo(
    () => () => setAddFollow((prev) => ({ ...prev, visible: false, ready: false })),
    []
  );

  const profilePop = useStageshowPopover(open, triggerRef, resetProfileFollow);
  const addPop = useStageshowPopover(addMenuOpen, addTriggerRef, resetAddFollow);

  // Keep open popovers anchored cleanly on window resize
  useEffect(() => {
    if (!open && !addMenuOpen) return;
    const onResize = () => {
      if (open && triggerRef.current) {
        profilePop.setAnchorRect(triggerRef.current.getBoundingClientRect());
      }
      if (addMenuOpen && addTriggerRef.current) {
        addPop.setAnchorRect(addTriggerRef.current.getBoundingClientRect());
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open, addMenuOpen, profilePop, addPop]);

  // Outside click and Escape dismissal
  useEffect(() => {
    if (!open && !addMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (open) {
        const insideTrigger = triggerRef.current?.contains(target);
        const insideMenu = menuRef.current?.contains(target);
        if (!insideTrigger && !insideMenu) {
          onOpenChange(false);
        }
      }
      if (addMenuOpen) {
        const insideAddTrigger = addTriggerRef.current?.contains(target);
        const insideAddMenu = addMenuRef.current?.contains(target);
        if (!insideAddTrigger && !insideAddMenu) {
          onAddMenuOpenChange(false);
        }
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (open) {
          onOpenChange(false);
          triggerRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
        }
        if (addMenuOpen) {
          onAddMenuOpenChange(false);
          addTriggerRef.current?.focus();
        }
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, addMenuOpen, onOpenChange, onAddMenuOpenChange]);

  const profilePos = useMemo(() => {
    if (!profilePop.anchorRect) return null;
    const menuW = 286;
    const pad = 12;
    const left = Math.max(
      pad,
      Math.min(profilePop.anchorRect.right - menuW, window.innerWidth - menuW - pad)
    );
    return {
      left: Math.round(left),
      top: Math.round(profilePop.anchorRect.bottom + 10),
    };
  }, [profilePop.anchorRect]);

  const addPos = useMemo(() => {
    if (!addPop.anchorRect) return null;
    const menuW = 232;
    const pad = 12;
    const left = Math.max(
      pad,
      Math.min(addPop.anchorRect.right - menuW, window.innerWidth - menuW - pad)
    );
    return {
      left: Math.round(left),
      top: Math.round(addPop.anchorRect.bottom + 10),
    };
  }, [addPop.anchorRect]);

  const handleRowEnter = (
    el: HTMLElement,
    setter: React.Dispatch<React.SetStateAction<FollowState>>
  ) => {
    const y = el.offsetTop;
    const h = el.offsetHeight;
    setter((prev) => {
      if (!prev.visible) {
        requestAnimationFrame(() => {
          setter((cur) => (cur.visible ? { ...cur, ready: true } : cur));
        });
        return { y, h, visible: true, ready: false };
      }
      return { y, h, visible: true, ready: true };
    });
  };

  const themeIndex = themeMode === 'light' ? 0 : themeMode === 'dark' ? 1 : 2;
  const gridIndex = columns <= 3 ? 0 : columns === 4 ? 1 : 2;

  const profilePhaseClass =
    profilePop.phase === 'open'
      ? 'is-open'
      : profilePop.phase === 'closing'
        ? 'is-closing'
        : 'is-mounting';

  const addPhaseClass =
    addPop.phase === 'open'
      ? 'is-open'
      : addPop.phase === 'closing'
        ? 'is-closing'
        : 'is-mounting';

  return (
    <div className="cosmos-toolbar-right">
      <button
        ref={addTriggerRef}
        type="button"
        className={`cosmos-add-pill ${addMenuOpen ? 'is-open' : ''}`}
        onClick={() => {
          onOpenChange(false);
          onAddMenuOpenChange(!addMenuOpen);
        }}
        title="Add Media (URL, Paste, or Files)"
        aria-label="Add media"
        aria-haspopup="menu"
        aria-expanded={addMenuOpen}
      >
        <PhIcon name="plus" size={14} />
        <span>Add</span>
      </button>

      <div ref={triggerRef} className={`cosmos-profile-trigger-group ${open ? 'is-open' : ''}`}>
        <button
          type="button"
          className={`cosmos-avatar-ring ${open ? 'is-open' : ''}`}
          onClick={() => {
            onAddMenuOpenChange(false);
            onOpenChange(!open);
          }}
          title={`${profile.workspaceName} & View Preferences`}
          aria-label={`Open ${profile.workspaceName} profile menu`}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <span className="cosmos-avatar-core" aria-hidden="true">
            {profile.avatarDataUrl ? (
              <img src={profile.avatarDataUrl} alt="" className="profile-avatar-img" />
            ) : (
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                <path d="M1 11L6 1L11 11H8.25L6 6.37L3.75 11H1Z" fill="currentColor" />
              </svg>
            )}
          </span>
        </button>

        <button
          type="button"
          className={`cosmos-chevron-circle ${open ? 'is-open' : ''}`}
          onClick={() => {
            onAddMenuOpenChange(false);
            onOpenChange(!open);
          }}
          title="Kestrel Vault & View Preferences"
          aria-label="Toggle Kestrel Vault menu"
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <PhIcon name="caret-down" size={14} className="cosmos-profile-chevron-icon" />
        </button>
      </div>

      {addPop.mounted &&
        addPos &&
        createPortal(
          <div
            ref={addMenuRef}
            className={`cosmos-add-popover ${addPhaseClass}`}
            role="menu"
            aria-label="Add media options"
            aria-hidden={addPop.phase !== 'open'}
            style={{ left: addPos.left, top: addPos.top }}
            onMouseLeave={resetAddFollow}
          >
            <div
              className={`profile-hover-follow ${addFollow.visible ? 'is-visible' : ''} ${addFollow.ready ? 'is-ready' : ''}`}
              aria-hidden="true"
              style={{
                height: addFollow.h,
                transform: `translate3d(0, ${addFollow.y}px, 0)`,
              }}
            />
            <button
              type="button"
              className="cosmos-profile-row"
              role="menuitem"
              style={{ '--row-i': 0 } as React.CSSProperties}
              onMouseEnter={(e) => handleRowEnter(e.currentTarget, setAddFollow)}
              onFocus={(e) => handleRowEnter(e.currentTarget, setAddFollow)}
              onClick={() => {
                onAddMenuOpenChange(false);
                onOpenAddUrl();
              }}
            >
              <span className="cosmos-profile-row-left">
                <PhIcon name="link-simple" size={15} />
                <span>Add from URL</span>
              </span>
              <span className="kbd-hint">⇧⌘U</span>
            </button>
            <button
              type="button"
              className="cosmos-profile-row"
              role="menuitem"
              style={{ '--row-i': 1 } as React.CSSProperties}
              onMouseEnter={(e) => handleRowEnter(e.currentTarget, setAddFollow)}
              onFocus={(e) => handleRowEnter(e.currentTarget, setAddFollow)}
              onClick={() => {
                onAddMenuOpenChange(false);
                onPasteClipboard();
              }}
            >
              <span className="cosmos-profile-row-left">
                <PhIcon name="clipboard" size={15} />
                <span>Paste Clipboard</span>
              </span>
              <span className="kbd-hint">⌘V</span>
            </button>
            <div className="cosmos-profile-divider" />
            <button
              type="button"
              className="cosmos-profile-row"
              role="menuitem"
              style={{ '--row-i': 2 } as React.CSSProperties}
              onMouseEnter={(e) => handleRowEnter(e.currentTarget, setAddFollow)}
              onFocus={(e) => handleRowEnter(e.currentTarget, setAddFollow)}
              onClick={() => {
                onAddMenuOpenChange(false);
                onImportFiles();
              }}
            >
              <span className="cosmos-profile-row-left">
                <PhIcon name="folder" size={15} />
                <span>Import Files</span>
              </span>
              <span className="kbd-hint">⌘O</span>
            </button>
          </div>,
          document.body
        )}

      {profilePop.mounted &&
        profilePos &&
        createPortal(
          <div
            ref={menuRef}
            className={`cosmos-profile-menu ${profilePhaseClass}`}
            role="menu"
            aria-label="Kestrel Vault profile menu"
            aria-hidden={profilePop.phase !== 'open'}
            style={{ left: profilePos.left, top: profilePos.top }}
          >
            <div className="cosmos-profile-list" onMouseLeave={resetProfileFollow}>
              <div
                className={`profile-hover-follow ${follow.visible ? 'is-visible' : ''} ${follow.ready ? 'is-ready' : ''}`}
                aria-hidden="true"
                style={{
                  height: follow.h,
                  transform: `translate3d(0, ${follow.y}px, 0)`,
                }}
              />

              <button
                type="button"
                className="cosmos-profile-row"
                role="menuitem"
                style={{ '--row-i': 0 } as React.CSSProperties}
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onClick={() => {
                  onOpenChange(false);
                  onOpenVaultSettings();
                }}
              >
                <span className="cosmos-profile-row-title">{profile.workspaceName}</span>
                <span className="cosmos-avatar-mini" aria-hidden="true">
                  {profile.avatarDataUrl ? (
                    <img src={profile.avatarDataUrl} alt="" className="profile-avatar-img" />
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                      <path d="M1 11L6 1L11 11H8.25L6 6.37L3.75 11H1Z" fill="currentColor" />
                    </svg>
                  )}
                </span>
              </button>

              <button
                type="button"
                className="cosmos-profile-row"
                role="menuitem"
                style={{ '--row-i': 1 } as React.CSSProperties}
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onClick={() => {
                  onOpenChange(false);
                  onSelectAllAssets();
                }}
              >
                <span className="cosmos-profile-row-left">
                  <span>All assets</span>
                  <span className="cosmos-profile-count-pill">{totalAssets}</span>
                </span>
                <PhIcon name="tray" size={16} className="cosmos-profile-row-icon" />
              </button>

              <button
                type="button"
                className="cosmos-profile-row"
                role="menuitem"
                style={{ '--row-i': 2 } as React.CSSProperties}
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onClick={() => {
                  onOpenChange(false);
                  onOpenVaultSettings();
                }}
              >
                <span>Profile &amp; settings</span>
                <PhIcon name="settings" size={16} className="cosmos-profile-row-icon" />
              </button>

              <button
                type="button"
                className="cosmos-profile-row"
                role="menuitem"
                style={{ '--row-i': 3 } as React.CSSProperties}
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onClick={() => {
                  onOpenChange(false);
                  onChooseFolder();
                }}
              >
                <span>Choose folder</span>
                <PhIcon name="folder" size={16} className="cosmos-profile-row-icon" />
              </button>

              <button
                type="button"
                className="cosmos-profile-row"
                role="menuitem"
                style={{ '--row-i': 4 } as React.CSSProperties}
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow)}
                onClick={() => {
                  onOpenChange(false);
                  onOpenAddUrl();
                }}
              >
                <span>Import from URL</span>
                <PhIcon name="link-simple" size={16} className="cosmos-profile-row-icon" />
              </button>
            </div>

            <div className="cosmos-profile-divider" />

            <div className="cosmos-profile-controls">
              <div className="cosmos-control-row">
                <span className="cosmos-control-label">Theme</span>
                <div className="cosmos-segmented" role="group" aria-label="Theme mode">
                  <span
                    className="cosmos-segmented-thumb"
                    aria-hidden="true"
                    style={{ transform: `translate3d(${themeIndex * 100}%, 0, 0)` }}
                  />
                  <button
                    type="button"
                    className={`cosmos-segmented-btn ${themeMode === 'light' ? 'is-active' : ''}`}
                    onClick={() => onSetThemeMode('light')}
                    aria-label="Light theme"
                    aria-pressed={themeMode === 'light'}
                    title="Light mode"
                  >
                    <PhIcon name="sun" size={14} />
                  </button>
                  <button
                    type="button"
                    className={`cosmos-segmented-btn ${themeMode === 'dark' ? 'is-active' : ''}`}
                    onClick={() => onSetThemeMode('dark')}
                    aria-label="Dark theme"
                    aria-pressed={themeMode === 'dark'}
                    title="Dark mode"
                  >
                    <PhIcon name="moon" size={14} />
                  </button>
                  <button
                    type="button"
                    className={`cosmos-segmented-btn ${themeMode === 'system' ? 'is-active' : ''}`}
                    onClick={() => onSetThemeMode('system')}
                    aria-label="System theme"
                    aria-pressed={themeMode === 'system'}
                    title="Match system appearance"
                  >
                    <PhIcon name="circle-half" size={14} />
                  </button>
                </div>
              </div>

              <div className="cosmos-control-row">
                <span className="cosmos-control-label">Grid size</span>
                <div className="cosmos-segmented" role="group" aria-label="Grid size">
                  <span
                    className="cosmos-segmented-thumb"
                    aria-hidden="true"
                    style={{ transform: `translate3d(${gridIndex * 100}%, 0, 0)` }}
                  />
                  {GRID_PRESETS.map((preset, idx) => {
                    const active = gridIndex === idx;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        className={`cosmos-segmented-btn is-roman ${active ? 'is-active' : ''}`}
                        onClick={() => onSetColumns(preset.cols)}
                        aria-label={preset.title}
                        aria-pressed={active}
                        title={preset.title}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="cosmos-control-row">
                <span className="cosmos-control-label">Color</span>
                <div className="cosmos-color-swatches" role="group" aria-label="Filter by color">
                  {PROFILE_COLOR_SWATCHES.map((sw) => {
                    const active = colorFilterHex?.toLowerCase() === sw.hex.toLowerCase();
                    return (
                      <button
                        key={sw.hex}
                        type="button"
                        className={`cosmos-color-dot ${active ? 'is-active' : ''}`}
                        style={{ background: sw.hex }}
                        onClick={() => onFilterColor(sw.hex)}
                        title={active ? `Clear ${sw.label} filter` : `Filter by ${sw.label}`}
                        aria-label={active ? `Clear ${sw.label} color filter` : `Filter by ${sw.label}`}
                        aria-pressed={active}
                      />
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                className="cosmos-sync-cta"
                onClick={() => {
                  onOpenChange(false);
                  onSyncNow();
                }}
              >
                <PhIcon name="cloud-check" size={15} />
                <span>Sync Google Drive</span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
