import React, { useEffect, useRef, useState } from 'react';
import { PhIcon } from '../icons';
import { useModalFocusTrap } from '../utils/focusTrap';

interface AddUrlModalProps {
  defaultFolder: string;
  onCapture: (urls: string[], folder: string) => Promise<void> | void;
  onClose: () => void;
}

function parseInputUrls(raw: string): string[] {
  return raw
    .split(/[\n\r\s]+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .map((token) => {
      if (/^https?:\/\//i.test(token)) return token;
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(token)) return `https://${token}`;
      return '';
    })
    .filter(Boolean);
}

export function AddUrlModal({ defaultFolder, onCapture, onClose }: AddUrlModalProps) {
  const [urlText, setUrlText] = useState('');
  const [busy, setBusy] = useState(false);

  const modalRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useModalFocusTrap(modalRef, true);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const parsedUrls = parseInputUrls(urlText);
  const canImport = parsedUrls.length > 0 && !busy;

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canImport) return;
    setBusy(true);
    try {
      await onCapture(parsedUrls, defaultFolder);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cmdk-layer" role="dialog" aria-modal="true" aria-label="Import from URL">
      <div className="cmdk-scrim" onClick={onClose} />
      <div className="vault-sheet capture-url-modal" ref={modalRef} tabIndex={-1}>
        <button
          type="button"
          className="capture-close-btn"
          onClick={onClose}
          aria-label="Close Import from URL"
        >
          <PhIcon name="x" size={14} />
        </button>

        <div className="capture-emblem-row" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 12 12" fill="none" className="capture-emblem-mark">
            <path d="M1 11L6 1L11 11H8.25L6 6.37L3.75 11H1Z" fill="currentColor" />
          </svg>
          <span className="capture-emblem-dot" />
          <PhIcon name="link-simple" size={20} className="capture-emblem-link" />
        </div>

        <h2 className="capture-title">Import from URL</h2>
        <p className="capture-subtitle">
          Paste any website, image, or video link.
        </p>

        <form className="capture-pill-form" onSubmit={submit}>
          <input
            ref={inputRef}
            type="text"
            className="capture-pill-input"
            value={urlText}
            onChange={(e) => setUrlText(e.target.value)}
            placeholder="Paste URL..."
            aria-label="Media or inspiration URL"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="submit"
            className={`capture-pill-submit ${canImport ? 'is-ready' : ''}`}
            disabled={!canImport}
          >
            {busy ? 'Importing...' : 'Import'}
          </button>
        </form>
      </div>
    </div>
  );
}
