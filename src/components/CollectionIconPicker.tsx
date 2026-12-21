import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  getCollectionIcons,
  isAllLucideIconsLoaded,
  loadAllLucideIcons,
  PhIcon,
  resolveCanonicalIconId,
  type CollectionIconOption,
} from '../icons';

export interface IconPickerAnchor {
  currentIcon: string;
  anchorRect: DOMRect;
  triggerEl?: HTMLElement | null;
  label?: string;
  onSelect: (iconId: string) => void;
}

type PickerPhase = 'closed' | 'mounting' | 'open' | 'closing';

const INITIAL_BATCH = 84;
const LOAD_STEP = 84;

interface CollectionIconPickerProps {
  picker: IconPickerAnchor | null;
  onClose: () => void;
}

export const CollectionIconPicker = React.memo(function CollectionIconPicker({
  picker,
  onClose,
}: CollectionIconPickerProps) {
  const [retained, setRetained] = useState<IconPickerAnchor | null>(picker);
  const [phase, setPhase] = useState<PickerPhase>(picker ? 'open' : 'closed');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(INITIAL_BATCH);
  const [catalog, setCatalog] = useState<CollectionIconOption[]>(() => getCollectionIcons());
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<PickerPhase>(phase);
  phaseRef.current = phase;

  useLayoutEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    let closeTimer = 0;

    if (picker) {
      setRetained(picker);
      setQuery('');
      setVisibleCount(INITIAL_BATCH);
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
        setRetained(null);
      }, 155);
    }

    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (closeTimer) window.clearTimeout(closeTimer);
    };
  }, [picker]);

  useEffect(() => {
    if (!picker || isAllLucideIconsLoaded()) return;
    let cancelled = false;
    setLoadingCatalog(true);
    loadAllLucideIcons()
      .then((all) => {
        if (!cancelled) {
          setCatalog(all);
          setLoadingCatalog(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadingCatalog(false);
      });
    return () => {
      cancelled = true;
    };
  }, [picker]);

  useEffect(() => {
    if (!picker) return;
    const focusTimer = window.setTimeout(() => {
      searchRef.current?.focus();
    }, 40);

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (picker.triggerEl && target && picker.triggerEl.contains(target)) {
        return;
      }
      if (panelRef.current && target && !panelRef.current.contains(target)) {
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

    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [picker, onClose]);

  const active = picker || retained;

  const pos = useMemo(() => {
    if (!active) return null;
    const panelW = 282;
    const estH = 336;
    const pad = 12;
    const rect = active.anchorRect;

    let left = rect.right + 10;
    if (left + panelW > window.innerWidth - pad) {
      left = Math.max(pad, Math.min(rect.left, window.innerWidth - panelW - pad));
    }
    const top = Math.max(pad, Math.min(rect.top - 10, window.innerHeight - estH - pad));
    return {
      left: Math.round(left),
      top: Math.round(top),
    };
  }, [active]);

  const filteredIcons = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catalog;
    const tokens = q.split(/\s+/).filter(Boolean);
    return catalog.filter((item) =>
      tokens.every((t) => item.searchText.includes(t))
    );
  }, [catalog, query]);

  const visibleIcons = useMemo(
    () => filteredIcons.slice(0, visibleCount),
    [filteredIcons, visibleCount]
  );

  if (phase === 'closed' || !active || !pos) return null;

  const canonicalCurrent = resolveCanonicalIconId(active.currentIcon);
  const phaseClass =
    phase === 'open' ? 'is-open' : phase === 'closing' ? 'is-closing' : 'is-mounting';

  const handleGridScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (
      visibleCount < filteredIcons.length &&
      el.scrollTop + el.clientHeight >= el.scrollHeight - 120
    ) {
      setVisibleCount((prev) => Math.min(filteredIcons.length, prev + LOAD_STEP));
    }
  };

  return createPortal(
    <div
      ref={panelRef}
      className={`icon-picker-popover ${phaseClass}`}
      role="dialog"
      aria-label={active.label || 'Choose collection icon'}
      aria-hidden={phase !== 'open'}
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).tagName !== 'INPUT') {
          e.stopPropagation();
        }
      }}
    >
      <div className="icon-picker-search-wrap">
        <PhIcon name="magnifying-glass" size={13} className="icon-picker-search-icon" />
        <input
          ref={searchRef}
          type="text"
          className="icon-picker-search-input"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setVisibleCount(INITIAL_BATCH);
            if (gridRef.current) gridRef.current.scrollTop = 0;
          }}
          placeholder={
            loadingCatalog
              ? 'Loading Lucide icons...'
              : `Search ${catalog.length.toLocaleString()} Lucide icons...`
          }
          aria-label="Search Lucide icons"
        />
        {query ? (
          <button
            type="button"
            className="icon-picker-clear"
            onClick={() => {
              setQuery('');
              setVisibleCount(INITIAL_BATCH);
              if (gridRef.current) gridRef.current.scrollTop = 0;
              searchRef.current?.focus();
            }}
            aria-label="Clear icon search"
          >
            <PhIcon name="x" size={12} />
          </button>
        ) : (
          <span className="icon-picker-count" aria-hidden="true">
            {loadingCatalog ? '...' : catalog.length.toLocaleString()}
          </span>
        )}
      </div>

      <div
        ref={gridRef}
        className="icon-picker-grid"
        role="listbox"
        aria-label="Lucide icons"
        aria-busy={loadingCatalog || undefined}
        onScroll={handleGridScroll}
      >
        {visibleIcons.length === 0 ? (
          <div className="icon-picker-empty">
            {loadingCatalog ? 'Loading full icon catalog...' : 'No matching Lucide icons'}
          </div>
        ) : (
          <>
            {visibleIcons.map((item) => {
              const isSelected = canonicalCurrent === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`icon-picker-cell ${isSelected ? 'is-selected' : ''}`}
                  title={item.label}
                  aria-label={item.label}
                  onClick={() => {
                    active.onSelect(item.id);
                    onClose();
                  }}
                >
                  <PhIcon name={item.id} size={17} />
                </button>
              );
            })}
            {loadingCatalog && (
              <div className="icon-picker-empty" style={{ gridColumn: '1 / -1', padding: '8px 0', fontSize: 11 }}>
                Loading full icon catalog...
              </div>
            )}
          </>
        )}
      </div>
    </div>,
    document.body
  );
});
