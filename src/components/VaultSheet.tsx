import React, { useRef } from 'react';
import { PhIcon } from '../icons';
import { useModalFocusTrap } from '../utils/focusTrap';
import type { SyncInfo } from '../types';

interface VaultSheetProps {
  sync: SyncInfo;
  onClose: () => void;
  onSyncNow: () => void;
  onConnectDetectedDrive: (path: string) => void;
  onChooseCustomFolder: () => void;
}

export function VaultSheet({
  sync,
  onClose,
  onSyncNow,
  onConnectDetectedDrive,
  onChooseCustomFolder,
}: VaultSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(sheetRef, true);

  return (
    <div className="cmdk-layer" role="dialog" aria-modal="true" aria-label="Kestrel Vault & Google Drive Sync">
      <div className="cmdk-scrim" onClick={onClose} />
      <div className="vault-sheet" ref={sheetRef} tabIndex={-1}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="kestrel-mark" style={{ width: 26, height: 26 }}>
              <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                <path d="M1 11L6 1L11 11H8.25L6 6.37L3.75 11H1Z" fill="currentColor" />
              </svg>
            </span>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>Kestrel Vault &amp; Google Drive</div>
              <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Local library with automatic folder sync</div>
            </div>
          </div>
          <button className="cmdk-esc-btn pressable" onClick={onClose} aria-label="Close Vault Settings">Esc</button>
        </div>

        <div className="inset-group">
          <div className="spec-row">
            <span className="spec-key">Active Vault Path</span>
            <span className="spec-val spec-val-strong">{sync.isGoogleDrive ? 'Google Drive' : 'Local Disk'}</span>
          </div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--ink-secondary)', wordBreak: 'break-all' }}>
            {sync.vaultPath}
          </div>
          <div className="group-hairline" />
          <div className="spec-row">
            <span className="spec-key">Indexed Assets</span>
            <span className="spec-val">{sync.totalAssets} items · Synced {sync.lastSyncedLabel}</span>
          </div>
        </div>

        {sync.detectedDrivePath && !sync.isGoogleDrive && (
          <button
            className="cta-btn cta-primary pressable"
            style={{ width: '100%', flex: 'none' }}
            onClick={() => onConnectDetectedDrive(sync.detectedDrivePath!)}
          >
            <PhIcon name="cloud-check" size={14} />
            <span>Move Vault to Google Drive Desktop</span>
          </button>
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          <button className="cta-btn cta-secondary pressable" onClick={onChooseCustomFolder}>
            <PhIcon name="folder" size={13} />
            <span>Choose Folder…</span>
          </button>
          <button className="cta-btn cta-primary pressable" onClick={onSyncNow}>
            <PhIcon name="cloud-check" size={13} />
            <span>Sync Now</span>
          </button>
        </div>
      </div>
    </div>
  );
}
