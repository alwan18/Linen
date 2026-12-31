import { useEffect, useRef, useState } from 'react';
import { Bookmark, Check, ChevronRight, Copy, Ellipsis, FolderClosed, Palette, ShieldCheck, X } from 'lucide-react';
import { isTauriRuntime, vaultApi } from '../api/vault';
import type { McpConfigInfo } from '../types';
import { useModalFocusTrap } from '../utils/focusTrap';
import { mcpAgents } from './mcpAgents';

const prompts = [
  { icon: FolderClosed, text: 'List the collections in my Linen vault' },
  { icon: Bookmark, text: 'Show me my five most recent bookmarks' },
  { icon: Palette, text: 'Find images with a deep blue palette' },
];

interface McpSheetProps {
  vaultPath: string;
  onClose: () => void;
}

export function McpSheet({ vaultPath, onClose }: McpSheetProps) {
  const preview = !isTauriRuntime();
  const sheet = useRef<HTMLDivElement>(null);
  const [agent, setAgent] = useState(mcpAgents[0]);
  const [expanded, setExpanded] = useState(false);
  const [config, setConfig] = useState<McpConfigInfo | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [feedback, setFeedback] = useState<{ copied?: string; message: string } | null>(null);
  useModalFocusTrap(sheet);

  useEffect(() => {
    sheet.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setConfig(null);
    setLoadFailed(false);
    vaultApi.getMcpConfig(vaultPath).then(
      (info) => {
        if (cancelled) return;
        if (info.vaultPath !== vaultPath) setLoadFailed(true);
        else setConfig(info);
      },
      () => { if (!cancelled) setLoadFailed(true); }
    );
    return () => { cancelled = true; };
  }, [vaultPath, attempt]);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), feedback.copied ? 1800 : 4000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy(text: string, label: string) {
    try {
      await vaultApi.copyText(text);
      setFeedback({ copied: text, message: `Copied ${label}` });
    } catch {
      setFeedback({ message: `Could not copy ${label}. Check clipboard access and try again.` });
    }
  }

  const configCopied = config && feedback?.copied === config.configJson;

  return (
    <div
      className="cmdk-layer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mcp-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="cmdk-scrim" onClick={onClose} />
      <div className="vault-sheet mcp-sheet" ref={sheet} tabIndex={-1}>
        <header className="sheet-header">
          <div className="sheet-title-wrap">
            <span className="profile-sheet-mark" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 12 12" fill="currentColor">
                <path d="M1 11L6 1L11 11H8.25L6 6.37L3.75 11H1Z" />
              </svg>
            </span>
            <div>
              <h2 className="sheet-title" id="mcp-title">AI &amp; MCP</h2>
              <p className="sheet-sub">Connect an agent to your vault</p>
            </div>
          </div>
          <button className="icon-btn-sm pressable" aria-label="Close AI & MCP" onClick={onClose}>
            <X size={15} />
          </button>
        </header>

        <div className="mcp-body">
          <nav className="mcp-agents" aria-label="Agents">
            <div className="overline">Agents</div>
            {mcpAgents.map((item) => (
              <button
                key={item.name}
                aria-pressed={agent === item}
                onClick={() => {
                  if (agent === item) return;
                  setAgent(item);
                  setExpanded(false);
                  setFeedback(null);
                }}
              >
                {item.iconPath ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path fillRule="evenodd" d={item.iconPath} />
                  </svg>
                ) : <Ellipsis size={18} />}
                {item.name}
              </button>
            ))}
          </nav>

          <ol className="mcp-steps" key={agent.name} aria-label={agent.name + ' setup'}>
            <li>
              <h3>Add Linen to {agent.name === 'Other agents' ? 'your agent' : agent.name}</h3>
              <p>{agent.setup}</p>
              {loadFailed ? (
                <div className="mcp-config-actions" role="alert">
                  Could not load the MCP configuration.
                  <button className="profile-mini-btn" onClick={() => setAttempt(attempt + 1)}>Retry</button>
                </div>
              ) : !config ? (
                <div role="status">Loading configuration…</div>
              ) : !config.binaryBuilt ? (
                <div className="sheet-surface-card mcp-config" role="alert">
                  <p className="mcp-warning">
                    Linen couldn’t find an executable MCP server. Move Linen.app to /Applications or build linen-mcp from source.
                  </p>
                  <div className="mcp-config-actions">
                    <button className="profile-mini-btn" onClick={() => setAttempt(attempt + 1)}>Retry</button>
                  </div>
                </div>
              ) : (
                <div className="sheet-surface-card mcp-config">
                  <div className="mcp-config-actions">
                    <button
                      className="mcp-disclosure"
                      aria-expanded={expanded}
                      aria-label={`${expanded ? 'Hide' : 'Show'} JSON for ${agent.filename}`}
                      onClick={() => setExpanded(!expanded)}
                    >
                      <ChevronRight size={14} />
                      {agent.filename}
                    </button>
                    <button className="profile-mini-btn" onClick={() => copy(config.configJson, 'MCP config')}>
                      {configCopied ? <Check size={14} /> : <Copy size={14} />}
                      {configCopied ? 'Copied' : 'Copy config'}
                    </button>
                  </div>
                  {config.warning && <p className="mcp-warning">{config.warning}</p>}
                  {expanded && (
                    <p className="sheet-sub">
                      {preview
                        ? 'Open Linen on your Mac to copy the configuration for your vault.'
                        : 'If you switch vaults, copy the new configuration into your agent and restart it.'}
                    </p>
                  )}
                  {expanded && <pre className="mcp-config-code" tabIndex={0}>{config.configJson}</pre>}
                </div>
              )}
            </li>
            <li>
              <h3>{agent.restart}</h3>
              <p>{agent.instructions}</p>
            </li>
            <li>
              <h3>Try a prompt</h3>
              <p>Copy a prompt and send it in a new chat to test the connection.</p>
              <div className="sheet-surface-card mcp-prompts">
                {prompts.map(({ icon: Icon, text }) => (
                  <button key={text} aria-label={`Copy prompt: ${text}`} onClick={() => copy(text, 'prompt')}>
                    <Icon size={17} />
                    <span>{text}</span>
                    {feedback?.copied === text ? <Check size={15} /> : <Copy size={15} />}
                  </button>
                ))}
              </div>
            </li>
          </ol>
        </div>

        <footer className="sheet-actions">
          <span className="mcp-access" title={vaultPath}>
            <ShieldCheck size={17} />
            <span>{preview ? 'Preview · Sample configuration' : `Read-only access to ${vaultPath}`}</span>
          </span>
          <span role="status" className={feedback?.copied ? 'mcp-sr-only' : 'mcp-warning'}>
            {feedback?.message}
          </span>
          <button className="cta-btn cta-primary pressable" onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
  );
}
