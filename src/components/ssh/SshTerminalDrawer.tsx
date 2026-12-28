import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Link2, Plus, Terminal as TerminalIcon, X } from 'lucide-react';
import {
  TerminalViewport,
  type TerminalTransport,
} from '@/components/terminal/TerminalViewport';
import { resolveTerminalIsDark } from '@/components/terminal/terminalTheme';
import { api } from '@/lib/tauri';
import type {
  NookiConfig,
  SshPtySessionInfo,
  SshPtySessionsChangedEvent,
} from '@/types';

const SSH_TERMINAL_TRANSPORT: TerminalTransport = {
  outputEventName: 'nooki:ssh-terminal-output',
  attach: (sessionId) => api.sshTerminalAttachSession(sessionId),
  write: (sessionId, data) => api.sshTerminalWrite(sessionId, data),
  resize: (sessionId, cols, rows) => api.sshTerminalResize(sessionId, cols, rows),
  clearScrollback: (sessionId) => api.sshTerminalClearScrollback(sessionId),
};

interface SshTerminalDrawerProps {
  hostId: string;
  hostName: string;
  currentPath: string;
  syncCwd: boolean;
  config: NookiConfig;
  height: number;
  onToggleSyncCwd: () => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function SshTerminalDrawer({
  hostId,
  hostName,
  currentPath,
  syncCwd,
  config,
  height,
  onToggleSyncCwd,
  onClose,
  onToast,
}: SshTerminalDrawerProps) {
  const [sessions, setSessions] = useState<SshPtySessionInfo[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const lastSyncedPathRef = useRef<string | null>(null);

  const systemDark = useMemo(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches,
    []
  );
  const isDark = resolveTerminalIsDark(
    config.theme,
    config.terminal?.theme_mode ?? 'auto',
    systemDark
  );

  const refreshSessions = useCallback(async () => {
    try {
      const list = await api.sshTerminalListSessions(hostId);
      setSessions(list);
      setActiveId((prev) =>
        prev && list.some((s) => s.id === prev) ? prev : list[0]?.id ?? null
      );
      return list;
    } catch {
      return [];
    }
  }, [hostId]);

  const createSession = useCallback(async () => {
    setCreating(true);
    try {
      const created = await api.sshTerminalCreateSession(
        hostId,
        currentPath || undefined,
        `${hostName}`,
        100,
        20
      );
      lastSyncedPathRef.current = currentPath;
      setSessions((prev) => [...prev, created]);
      setActiveId(created.id);
    } catch (e) {
      onToast(String(e));
    } finally {
      setCreating(false);
    }
  }, [hostId, hostName, currentPath, onToast]);

  useEffect(() => {
    let cancelled = false;
    void refreshSessions().then((list) => {
      if (!cancelled && list.length === 0) {
        void createSession();
      }
    });
    let unlisten: (() => void) | null = null;
    void listen<SshPtySessionsChangedEvent>('nooki:ssh-terminal-sessions-changed', (ev) => {
      if (ev.payload.host_id === hostId) {
        void refreshSessions();
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId]);

  // Synchronize remote shell cwd with active Finder folder when enabled
  useEffect(() => {
    if (!syncCwd || !activeId || !currentPath) return;
    if (lastSyncedPathRef.current === currentPath) return;
    lastSyncedPathRef.current = currentPath;
    void api.sshTerminalCd(activeId, currentPath).catch(() => {});
  }, [syncCwd, activeId, currentPath]);

  const closeSession = async (id: string) => {
    try {
      await api.sshTerminalCloseSession(id);
      await refreshSessions();
    } catch (e) {
      onToast(String(e));
    }
  };

  return (
    <section
      aria-label="Terminal SSH intégré"
      className="border-t flex flex-col shrink-0 overflow-hidden"
      style={{
        height: `${height}px`,
        borderColor: 'var(--border-strong)',
        backgroundColor: 'var(--bg-surface)',
      }}
    >
      <div
        className="h-9 px-3 border-b flex items-center justify-between gap-2 text-xs shrink-0 select-none"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto">
          <TerminalIcon className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          {sessions.map((s, idx) => (
            <div
              key={s.id}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] shrink-0 cursor-pointer ${
                s.id === activeId
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] font-semibold shadow-xs'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
              onClick={() => setActiveId(s.id)}
            >
              <span>
                {s.title} {sessions.length > 1 ? `#${idx + 1}` : ''}
              </span>
              <button
                type="button"
                aria-label="Fermer onglet terminal SSH"
                onClick={(e) => {
                  e.stopPropagation();
                  void closeSession(s.id);
                }}
                className="hover:text-[var(--status-danger)] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={creating}
            onClick={() => void createSession()}
            title="Nouveau terminal SSH"
            className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleSyncCwd}
            title="Synchroniser automatiquement le dossier courant avec le terminal"
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border cursor-pointer ${
              syncCwd ? 'text-[var(--accent)] border-[var(--accent)]' : 'text-[var(--text-muted)]'
            }`}
            style={{
              backgroundColor: syncCwd ? 'var(--accent-soft)' : 'transparent',
              borderColor: syncCwd ? 'var(--accent)' : 'var(--border-subtle)',
            }}
          >
            <Link2 className="w-3 h-3" />
            Sync dossier
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Masquer le terminal SSH"
            className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {activeId ? (
        <TerminalViewport
          sessionId={activeId}
          transport={SSH_TERMINAL_TRANSPORT}
          isDark={isDark}
          fontSize={config.terminal?.font_size ?? 13}
          confirmMultilinePaste={config.terminal?.confirm_multiline_paste ?? true}
          autoFocus={false}
          onRequestNewTab={() => void createSession()}
          onRequestCloseTab={() => void closeSession(activeId)}
          onRequestMultilinePaste={() => {
            onToast('Collage multiligne bloqué par sécurité dans le terminal SSH.');
          }}
          onToast={onToast}
        />
      ) : (
        <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
          Ouverture de la session SSH…
        </div>
      )}
    </section>
  );
}
