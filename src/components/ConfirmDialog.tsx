import React, { useEffect, useRef } from 'react';
import { PhIcon } from '../icons';
import { useModalFocusTrap } from '../utils/focusTrap';

export interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  danger = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onCancel]);

  return (
    <div className="cmdk-layer" role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title" aria-describedby="confirm-dialog-desc">
      <div className="cmdk-scrim" onClick={onCancel} />
      <div className="confirm-dialog" ref={dialogRef} tabIndex={-1}>
        <div className="confirm-dialog-head">
          <span className={`confirm-icon-badge ${danger ? 'is-danger' : ''}`} aria-hidden="true">
            <PhIcon name="trash" size={14} />
          </span>
          <h2 id="confirm-dialog-title" className="confirm-dialog-title">{title}</h2>
        </div>
        <p id="confirm-dialog-desc" className="confirm-dialog-desc">{description}</p>
        <div className="confirm-dialog-actions">
          <button type="button" className="cta-btn cta-secondary pressable" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={`cta-btn pressable ${danger ? 'cta-danger' : 'cta-primary'}`}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
