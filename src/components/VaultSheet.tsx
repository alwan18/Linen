import React, { useEffect, useRef, useState } from 'react';
import { PhIcon } from '../icons';
import { useModalFocusTrap } from '../utils/focusTrap';
import { vaultApi } from '../api/vault';
import type { McpConfigInfo, SyncInfo } from '../types';

export interface WorkspaceProfile {
  workspaceName: string;
  avatarDataUrl: string | null;
}

interface VaultSheetProps {
  sync: SyncInfo;
  profile: WorkspaceProfile;
  onUpdateProfile: (next: WorkspaceProfile, toastMessage?: string) => void;
  onClose: () => void;
  onSyncNow: () => void;
  onChooseCustomFolder: () => void;
  onCopyText?: (text: string, label: string) => void;
}

function cropAvatarToDataUrl(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('Empty image data'));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format'));
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const side = Math.min(w, h);
        const sx = Math.floor((w - side) / 2);
        const sy = Math.floor((h - side) / 2);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(src);
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL('image/webp', 0.9));
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export function VaultSheet({
  sync,
  profile,
  onUpdateProfile,
  onClose,
  onSyncNow,
  onChooseCustomFolder,
  onCopyText,
}: VaultSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [nameDraft, setNameDraft] = useState(profile.workspaceName);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [mcpConfig, setMcpConfig] = useState<McpConfigInfo | null>(null);
  const [mcpExpanded, setMcpExpanded] = useState(false);
  const [mcpCopied, setMcpCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  useModalFocusTrap(sheetRef, true);

  useEffect(() => {
    let cancelled = false;
    vaultApi
      .getMcpConfig(sync.vaultPath)
      .then((info) => {
        if (!cancelled) setMcpConfig(info);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, [sync.vaultPath]);

  const handleCopyMcpConfig = () => {
    if (!mcpConfig) return;
    if (onCopyText) {
      onCopyText(mcpConfig.configJson, 'MCP config');
    } else {
      vaultApi.copyText(mcpConfig.configJson).catch(() => {});
    }
    setMcpCopied(true);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setMcpCopied(false), 1800);
  };

  useEffect(() => {
    setNameDraft(profile.workspaceName);
  }, [profile.workspaceName]);

  const commitWorkspaceName = (notify = false) => {
    const clean = nameDraft.trim() || 'Linen Vault';
    setNameDraft(clean);
    if (clean !== profile.workspaceName) {
      onUpdateProfile(
        { ...profile, workspaceName: clean },
        notify ? `Workspace renamed to "${clean}"` : undefined
      );
    }
  };

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUploadError('Please choose an image file (PNG, JPG, WebP, or GIF).');
      return;
    }
    setUploadError(null);
    try {
      const dataUrl = await cropAvatarToDataUrl(file, 256);
      onUpdateProfile(
        { workspaceName: nameDraft.trim() || profile.workspaceName || 'Linen Vault', avatarDataUrl: dataUrl },
        'Profile image updated'
      );
    } catch {
      setUploadError('Could not load that image. Try another file.');
    }
  };

  const handleClose = () => {
    commitWorkspaceName(false);
    onClose();
  };

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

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

  return (
    <div className="cmdk-layer" role="dialog" aria-modal="true" aria-label="Profile & Vault Settings">
      <div className="cmdk-scrim" onClick={handleClose} />
      <div className="vault-sheet" ref={sheetRef} tabIndex={-1}>
        <div className="sheet-header">
          <div className="sheet-title-wrap">
            <span className="profile-sheet-mark" aria-hidden="true">
              {profile.avatarDataUrl ? (
                <img src={profile.avatarDataUrl} alt="" className="profile-avatar-img" />
              ) : (
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                  <path d="M1 11L6 1L11 11H8.25L6 6.37L3.75 11H1Z" fill="currentColor" />
                </svg>
              )}
            </span>
            <div>
              <div className="sheet-title">{nameDraft.trim() || 'Linen Vault'}</div>
              <div className="sheet-sub">Profile &amp; workspace settings</div>
            </div>
          </div>
          <button type="button" className="icon-btn-sm pressable" onClick={handleClose} aria-label="Close Settings">
            <PhIcon name="x" size={14} />
          </button>
        </div>

        <div className="sheet-surface-card">
          <div className="profile-editor-row">
            <button
              type="button"
              className="profile-avatar-upload-btn"
              onClick={() => avatarInputRef.current?.click()}
              aria-label="Upload profile image"
              title="Upload profile image"
            >
              {profile.avatarDataUrl ? (
                <img src={profile.avatarDataUrl} alt={profile.workspaceName} className="profile-avatar-img" />
              ) : (
                <span className="profile-avatar-fallback" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 12 12" fill="none">
                    <path d="M1 11L6 1L11 11H8.25L6 6.37L3.75 11H1Z" fill="currentColor" />
                  </svg>
                </span>
              )}
              <span className="profile-avatar-overlay" aria-hidden="true">
                <PhIcon name="camera" size={14} />
              </span>
            </button>

            <div className="profile-editor-meta">
              <div className="profile-editor-label">Profile photo</div>
              <div className="profile-editor-actions">
                <button
                  type="button"
                  className="profile-mini-btn"
                  onClick={() => avatarInputRef.current?.click()}
                >
                  <PhIcon name="export" size={12} />
                  <span>{profile.avatarDataUrl ? 'Change image' : 'Upload image'}</span>
                </button>
                {profile.avatarDataUrl && (
                  <button
                    type="button"
                    className="profile-mini-btn is-subtle"
                    onClick={() => {
                      setUploadError(null);
                      onUpdateProfile(
                        { workspaceName: nameDraft.trim() || profile.workspaceName || 'Linen Vault', avatarDataUrl: null },
                        'Profile image removed'
                      );
                    }}
                  >
                    Remove
                  </button>
                )}
              </div>
              {uploadError && <div className="profile-upload-error">{uploadError}</div>}
            </div>

            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={handleAvatarFileChange}
            />
          </div>

          <div className="group-hairline" />

          <div className="profile-name-field">
            <label htmlFor="linen-workspace-name" className="spec-key">
              Workspace name
            </label>
            <div className="profile-name-input-row">
              <input
                id="linen-workspace-name"
                type="text"
                className="profile-name-input"
                value={nameDraft}
                maxLength={48}
                placeholder="Linen Vault"
                onChange={(e) => {
                  setNameDraft(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitWorkspaceName(true);
                  }
                }}
              />
              {nameDraft.trim() && nameDraft.trim() !== profile.workspaceName && (
                <button
                  type="button"
                  className="profile-mini-btn"
                  onClick={() => commitWorkspaceName(true)}
                >
                  Save
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="sheet-surface-card">
          <div className="spec-row">
            <span className="spec-key">Location</span>
            <span className="spec-val spec-val-strong">{sync.vaultPath}</span>
          </div>
          <div className="group-hairline" />
          <div className="spec-row">
            <span className="spec-key">Library</span>
            <span className="spec-val">{sync.totalAssets} items · Synced {sync.lastSyncedLabel}</span>
          </div>
        </div>

        <div className="sheet-surface-card">
          <div className="mcp-card-head">
            <div className="mcp-card-title-row">
              <span className="spec-key">AI &amp; MCP</span>
              <span className="mcp-status-pill">Read-only stdio</span>
            </div>
            <div className="mcp-card-actions">
              <button
                type="button"
                className="profile-mini-btn is-subtle"
                onClick={() => setMcpExpanded((prev) => !prev)}
                disabled={!mcpConfig}
              >
                {mcpExpanded ? 'Hide JSON' : 'Show JSON'}
              </button>
              <button
                type="button"
                className="profile-mini-btn"
                onClick={handleCopyMcpConfig}
                disabled={!mcpConfig}
              >
                <PhIcon name={mcpCopied ? 'check' : 'copy'} size={12} />
                <span>{mcpCopied ? 'Copied' : 'Copy Config'}</span>
              </button>
            </div>
          </div>
          <p className="mcp-card-desc">
            Lets Antigravity, Claude, and Cursor read assets, collections, colors, and images from your vault.
          </p>
          {mcpConfig?.warning && (
            <div className="mcp-card-warn">{mcpConfig.warning}</div>
          )}
          {mcpConfig && !mcpConfig.binaryBuilt && (
            <div className="mcp-card-warn">
              MCP server binary was not found alongside Linen.app. Move Linen.app into <code>/Applications</code> or build from source.
            </div>
          )}
          {mcpExpanded && mcpConfig && (
            <pre className="mcp-config-code" aria-label="MCP server JSON configuration">
              {mcpConfig.configJson}
            </pre>
          )}
        </div>

        <div className="sheet-actions">
          <button type="button" className="cta-btn cta-secondary pressable" onClick={onChooseCustomFolder}>
            <PhIcon name="folder" size={13} />
            <span>Choose Folder…</span>
          </button>
          <button type="button" className="cta-btn cta-primary pressable" onClick={onSyncNow}>
            <PhIcon name="cloud-check" size={13} />
            <span>Sync Now</span>
          </button>
        </div>
      </div>
    </div>
  );
}
