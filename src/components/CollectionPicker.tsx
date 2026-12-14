import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PhIcon } from '../icons';
import type { Collection } from '../types';

interface CollectionPickerProps {
  value: string;
  placeholder?: string;
  collections: Collection[];
  onChange: (folder: string) => void;
  ariaLabel: string;
  dropUp?: boolean;
  compact?: boolean;
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  maxHeight: number;
  origin: string;
}

export function CollectionPicker({
  value,
  placeholder,
  collections,
  onChange,
  ariaLabel,
  dropUp = false,
  compact = false,
}: CollectionPickerProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setCoords(null);
      return;
    }

    const compute = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const pad = 12;
      const gap = 6;
      const spaceBelow = window.innerHeight - rect.bottom - pad - gap;
      const spaceAbove = rect.top - pad - gap;
      const openUpward = dropUp || (spaceBelow < 200 && spaceAbove > spaceBelow);

      const maxHeight = Math.max(140, Math.min(300, openUpward ? spaceAbove : spaceBelow));
      const alignLeft = dropUp;

      if (openUpward) {
        setCoords({
          bottom: window.innerHeight - rect.top + gap,
          ...(alignLeft
            ? { left: Math.max(pad, Math.min(rect.left, window.innerWidth - 190)) }
            : { right: Math.max(pad, window.innerWidth - rect.right) }),
          maxHeight,
          origin: alignLeft ? 'bottom left' : 'bottom right',
        });
      } else {
        setCoords({
          top: rect.bottom + gap,
          ...(alignLeft
            ? { left: Math.max(pad, Math.min(rect.left, window.innerWidth - 190)) }
            : { right: Math.max(pad, window.innerWidth - rect.right) }),
          maxHeight,
          origin: alignLeft ? 'top left' : 'top right',
        });
      }
    };

    compute();
    const onScroll = (e: Event) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      compute();
    };
    window.addEventListener('resize', compute);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', compute);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, dropUp]);

  useEffect(() => {
    if (!open) return;
    const focusSelectedOrFirst = () => {
      const menu = menuRef.current;
      if (!menu) return;
      const selected = menu.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      const first = menu.querySelector<HTMLButtonElement>('[role="option"]');
      (selected || first)?.focus();
    };
    const raf = requestAnimationFrame(focusSelectedOrFirst);

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (!menuRef.current) return;
      const options = Array.from(menuRef.current.querySelectorAll<HTMLButtonElement>('[role="option"]'));
      if (options.length === 0) return;
      const curIdx = options.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        options[(curIdx + 1) % options.length].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        options[(curIdx - 1 + options.length) % options.length].focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        options[0].focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        options[options.length - 1].focus();
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const roots = collections
    .filter((c) => !c.parent)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const displayLabel = placeholder && value === '__placeholder__'
    ? placeholder
    : value || 'Uncategorized';

  const pick = (folder: string) => {
    onChange(folder);
    setOpen(false);
  };

  return (
    <div className={`kestrel-picker ${open ? 'is-open' : ''}`} ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`kestrel-picker-trigger pressable ${compact ? 'is-compact' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
      >
        <span className="kestrel-picker-label">{displayLabel}</span>
        <PhIcon name="caret-up-down" size={10} className="kestrel-picker-icon" />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            className="kestrel-picker-menu is-portal"
            role="listbox"
            aria-label={ariaLabel}
            style={{
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              right: coords.right,
              maxHeight: coords.maxHeight,
              transformOrigin: coords.origin,
            }}
          >
            <button
              type="button"
              role="option"
              aria-selected={value === ''}
              className={`kestrel-picker-option ${value === '' ? 'is-selected' : ''}`}
              onClick={() => pick('')}
            >
              <span className="kestrel-picker-opt-label">Uncategorized</span>
              {value === '' && <PhIcon name="check" size={11} />}
            </button>

            {roots.map((root) => {
              const kids = collections
                .filter((c) => c.parent === root.name)
                .sort((a, b) => a.sortOrder - b.sortOrder);
              return (
                <React.Fragment key={root.id}>
                  <div className="kestrel-picker-divider" />
                  <button
                    type="button"
                    role="option"
                    aria-selected={value === root.name}
                    className={`kestrel-picker-option is-root ${value === root.name ? 'is-selected' : ''}`}
                    onClick={() => pick(root.name)}
                  >
                    <span className="kestrel-picker-opt-label">{root.name}</span>
                    {value === root.name && <PhIcon name="check" size={11} />}
                  </button>
                  {kids.map((kid) => (
                    <button
                      key={kid.id}
                      type="button"
                      role="option"
                      aria-selected={value === kid.name}
                      className={`kestrel-picker-option is-child ${value === kid.name ? 'is-selected' : ''}`}
                      onClick={() => pick(kid.name)}
                    >
                      <span className="kestrel-picker-opt-label">{kid.name}</span>
                      {value === kid.name && <PhIcon name="check" size={11} />}
                    </button>
                  ))}
                </React.Fragment>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
