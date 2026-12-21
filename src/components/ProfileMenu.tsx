import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PhIcon } from '../icons';
import { AppleSlider } from './AppleSlider';
import type { WorkspaceProfile } from './VaultSheet';

export type ThemeMode = 'light' | 'dark' | 'system';
type PopoverPhase = 'closed' | 'mounting' | 'open' | 'closing';

const GRID_SCALE_STOPS = [0, 4, 8, 16, 24] as const;

interface ProfileMenuProps {
  open: boolean;
  addMenuOpen: boolean;
  profile: WorkspaceProfile;
  totalAssets: number;
  themeMode: ThemeMode;
  columns: number;
  gridGap: number;
  cardRadius: number;
  selectMode: boolean;
  onOpenChange: (open: boolean) => void;
  onAddMenuOpenChange: (open: boolean) => void;
  onSelectAllAssets: () => void;
  onToggleSelectMode: () => void;
  onOpenVaultSettings: () => void;
  onChooseFolder: () => void;
  onOpenAddUrl: () => void;
  onPasteClipboard: () => void;
  onImportFiles: () => void;
  onSetThemeMode: (mode: ThemeMode) => void;
  onSetColumns: (cols: number) => void;
  onSetGridGap: (gap: number) => void;
  onSetCardRadius: (radius: number) => void;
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
  gridGap,
  cardRadius,
  selectMode,
  onOpenChange,
  onAddMenuOpenChange,
  onSelectAllAssets,
  onToggleSelectMode,
  onOpenVaultSettings,
  onChooseFolder,
  onOpenAddUrl,
  onPasteClipboard,
  onImportFiles,
  onSetThemeMode,
  onSetColumns,
  onSetGridGap,
  onSetCardRadius,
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

  const profileFollowRafRef = useRef<number | null>(null);
  const addFollowRafRef = useRef<number | null>(null);
  const profileFollowVisibleRef = useRef(false);
  const addFollowVisibleRef = useRef(false);

  const cancelFollowRaf = (ref: React.MutableRefObject<number | null>) => {
    if (ref.current !== null) {
      cancelAnimationFrame(ref.current);
      ref.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cancelFollowRaf(profileFollowRafRef);
      cancelFollowRaf(addFollowRafRef);
    };
  }, []);

  const resetProfileFollow = useMemo(
    () => () => {
      cancelFollowRaf(profileFollowRafRef);
      profileFollowVisibleRef.current = false;
      setFollow((prev) => ({ ...prev, visible: false, ready: false }));
    },
    []
  );
  const resetAddFollow = useMemo(
    () => () => {
      cancelFollowRaf(addFollowRafRef);
      addFollowVisibleRef.current = false;
      setAddFollow((prev) => ({ ...prev, visible: false, ready: false }));
    },
    []
  );

  const profilePop = useStageshowPopover(open, triggerRef, resetProfileFollow);
  const addPop = useStageshowPopover(addMenuOpen, addTriggerRef, resetAddFollow);
  const { setAnchorRect: setProfileAnchorRect } = profilePop;
  const { setAnchorRect: setAddAnchorRect } = addPop;

  // Keep open popovers anchored cleanly on window resize
  useEffect(() => {
    if (!open && !addMenuOpen) return;
    const onResize = () => {
      if (open && triggerRef.current) {
        setProfileAnchorRect(triggerRef.current.getBoundingClientRect());
      }
      if (addMenuOpen && addTriggerRef.current) {
        setAddAnchorRect(addTriggerRef.current.getBoundingClientRect());
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open, addMenuOpen, setProfileAnchorRect, setAddAnchorRect]);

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
    const menuW = 276;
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
    setter: React.Dispatch<React.SetStateAction<FollowState>>,
    rafRef: React.MutableRefObject<number | null>,
    visibleRef: React.MutableRefObject<boolean>
  ) => {
    const y = el.offsetTop;
    const h = el.offsetHeight;
    if (!visibleRef.current) {
      cancelFollowRaf(rafRef);
      visibleRef.current = true;
      setter({ y, h, visible: true, ready: false });
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        if (visibleRef.current) {
          setter((cur) => (cur.visible ? { ...cur, ready: true } : cur));
        }
      });
    } else {
      setter({ y, h, visible: true, ready: true });
    }
  };

  const themeIndex = themeMode === 'light' ? 0 : themeMode === 'dark' ? 1 : 2;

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
          title="Linen Vault & View Preferences"
          aria-label="Toggle Linen Vault menu"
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
              className="cosmos-profile-row cosmos-add-item"
              role="menuitem"
              style={{ '--row-i': 0 } as React.CSSProperties}
              onMouseEnter={(e) => handleRowEnter(e.currentTarget, setAddFollow, addFollowRafRef, addFollowVisibleRef)}
              onFocus={(e) => handleRowEnter(e.currentTarget, setAddFollow, addFollowRafRef, addFollowVisibleRef)}
              onClick={() => {
                onAddMenuOpenChange(false);
                onOpenAddUrl();
              }}
            >
              <span className="cosmos-add-item-left">
                <span className="cosmos-add-icon-circle" aria-hidden="true">
                  <PhIcon name="link-simple" size={19} />
                </span>
                <span className="cosmos-add-copy">
                  <span className="cosmos-add-title">Add from URL</span>
                  <span className="cosmos-add-sub">Any website, image, or video</span>
                </span>
              </span>
            </button>
            <button
              type="button"
              className="cosmos-profile-row cosmos-add-item"
              role="menuitem"
              style={{ '--row-i': 1 } as React.CSSProperties}
              onMouseEnter={(e) => handleRowEnter(e.currentTarget, setAddFollow, addFollowRafRef, addFollowVisibleRef)}
              onFocus={(e) => handleRowEnter(e.currentTarget, setAddFollow, addFollowRafRef, addFollowVisibleRef)}
              onClick={() => {
                onAddMenuOpenChange(false);
                onPasteClipboard();
              }}
            >
              <span className="cosmos-add-item-left">
                <span className="cosmos-add-icon-circle" aria-hidden="true">
                  <PhIcon name="clipboard" size={19} />
                </span>
                <span className="cosmos-add-copy">
                  <span className="cosmos-add-title">Paste Clipboard</span>
                  <span className="cosmos-add-sub">Copied image or link</span>
                </span>
              </span>
            </button>
            <button
              type="button"
              className="cosmos-profile-row cosmos-add-item"
              role="menuitem"
              style={{ '--row-i': 2 } as React.CSSProperties}
              onMouseEnter={(e) => handleRowEnter(e.currentTarget, setAddFollow, addFollowRafRef, addFollowVisibleRef)}
              onFocus={(e) => handleRowEnter(e.currentTarget, setAddFollow, addFollowRafRef, addFollowVisibleRef)}
              onClick={() => {
                onAddMenuOpenChange(false);
                onImportFiles();
              }}
            >
              <span className="cosmos-add-item-left">
                <span className="cosmos-add-icon-circle" aria-hidden="true">
                  <PhIcon name="folder" size={19} />
                </span>
                <span className="cosmos-add-copy">
                  <span className="cosmos-add-title">Import Files</span>
                  <span className="cosmos-add-sub">Images, videos, or local files</span>
                </span>
              </span>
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
            aria-label="Linen Vault profile menu"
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
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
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
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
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
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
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
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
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
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
                onClick={() => {
                  onOpenChange(false);
                  onOpenAddUrl();
                }}
              >
                <span>Import from URL</span>
                <PhIcon name="link-simple" size={16} className="cosmos-profile-row-icon" />
              </button>

              <button
                type="button"
                className="cosmos-profile-row"
                role="menuitemcheckbox"
                aria-checked={selectMode}
                style={{ '--row-i': 5 } as React.CSSProperties}
                onMouseEnter={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
                onFocus={(e) => handleRowEnter(e.currentTarget, setFollow, profileFollowRafRef, profileFollowVisibleRef)}
                onClick={() => {
                  onOpenChange(false);
                  onToggleSelectMode();
                }}
              >
                <span className="cosmos-profile-row-left">
                  <span>{selectMode ? 'Exit multi-select' : 'Multi-select'}</span>
                  {selectMode && <span className="cosmos-profile-count-pill">Active</span>}
                </span>
                <PhIcon name="mouse-pointer-2" size={16} className="cosmos-profile-row-icon" />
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

              <AppleSlider
                label="Columns"
                value={columns}
                min={2}
                max={6}
                step={1}
                valueLabel={String(columns)}
                onChange={onSetColumns}
                ariaLabel="Grid columns"
              />

              <AppleSlider
                label="Padding"
                value={gridGap}
                min={0}
                max={24}
                stops={GRID_SCALE_STOPS}
                valueLabel={`${gridGap}px`}
                onChange={onSetGridGap}
                ariaLabel="Grid spacing padding"
              />

              <AppleSlider
                label="Corners"
                value={cardRadius}
                min={0}
                max={24}
                stops={GRID_SCALE_STOPS}
                valueLabel={`${cardRadius}px`}
                onChange={onSetCardRadius}
                ariaLabel="Card corner radius"
              />
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
