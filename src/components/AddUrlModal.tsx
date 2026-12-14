import React, { useEffect, useRef, useState } from 'react';
import { PhIcon } from '../icons';
import { useModalFocusTrap } from '../utils/focusTrap';
import { CollectionPicker } from './CollectionPicker';
import type { Collection } from '../types';

interface AddUrlModalProps {
  collections: Collection[];
  defaultFolder: string;
  onCapture: (urls: string[], folder: string, tags: string[]) => Promise<void> | void;
  onClose: () => void;
}

export function AddUrlModal({ collections, defaultFolder, onCapture, onClose }: AddUrlModalProps) {
  const [urlText, setUrlText] = useState('');
  const [folder, setFolder] = useState(defaultFolder);
  const [tagsText, setTagsText] = useState('');
  const [busy, setBusy] = useState(false);

  const modalRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useModalFocusTrap(modalRef, true);

  useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const parsedUrls = urlText
    .split(/[\n\r\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));

  const submit = async () => {
    if (parsedUrls.length === 0 || busy) return;
    const tags = tagsText
      .split(',')
      .map((t) => t.trim().replace(/^#+/, ''))
      .filter(Boolean);
    setBusy(true);
    try {
      await onCapture(parsedUrls, folder, tags);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cmdk-layer" role="dialog" aria-modal="true" aria-label="Capture from URL">
      <div className="cmdk-scrim" onClick={onClose} />
      <div className="vault-sheet capture-url-modal" ref={modalRef} tabIndex={-1}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <span className="confirm-icon-badge" aria-hidden="true">
              <PhIcon name="link-simple" size={14} />
            </span>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>Capture from URL</div>
              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                Savee, Designeer, Recent, Pinterest, or direct image &amp; video links
              </div>
            </div>
          </div>
          <button type="button" className="icon-btn-sm pressable" onClick={onClose} aria-label="Close Capture from URL">
            <PhIcon name="x" size={14} />
          </button>
        </div>

        <div className="inset-group" style={{ gap: 6 }}>
          <span className="overline">Paste one or more URLs</span>
          <textarea
            ref={inputRef}
            className="capture-url-textarea"
            rows={3}
            value={urlText}
            onChange={(e) => setUrlText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={"https://designeer.xyz/finds/...\nhttps://recent.design/i/...\nhttps://savee.com/i/...\nhttps://pinterest.com/pin/..."}
            aria-label="Inspiration or media URLs"
          />
          <div className="capture-platform-hints">
            <span className="capture-site-pill">savee.com</span>
            <span className="capture-site-pill">designeer.xyz</span>
            <span className="capture-site-pill">recent.design</span>
            <span className="capture-site-pill">pinterest.com</span>
          </div>
        </div>

        <div className="inset-group" style={{ gap: 10 }}>
          <div className="spec-row">
            <span className="overline">Collection</span>
            <CollectionPicker
              value={folder}
              collections={collections}
              onChange={setFolder}
              ariaLabel="Target collection"
            />
          </div>
          <div className="group-hairline" />
          <div className="spec-row" style={{ gap: 12 }}>
            <span className="overline">Tags</span>
            <input
              type="text"
              className="capture-tags-input"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="Motion, UI, Editorial (optional)"
              aria-label="Optional comma-separated tags"
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="cta-btn cta-secondary pressable" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="cta-btn cta-primary pressable"
            disabled={parsedUrls.length === 0 || busy}
            style={{ opacity: parsedUrls.length === 0 || busy ? 0.5 : 1 }}
            onClick={submit}
          >
            <PhIcon name={busy ? 'arrows-clockwise' : 'plus'} size={13} />
            <span>
              {busy
                ? 'Capturing...'
                : parsedUrls.length > 1
                  ? `Capture ${parsedUrls.length} Links`
                  : 'Capture Media'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
