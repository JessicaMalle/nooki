import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { CornerDownRight, Link2, Plus, Terminal as TerminalIcon, X } from 'lucide-react';
import {
  TerminalViewport,
  type TerminalTransport,
} from '@/components/terminal/TerminalViewport';
import { resolveTerminalIsDark } from '@/components/terminal/terminalTheme';
import { useAppearance } from '@/context/AppearanceContext';
import { api } from '@/lib/tauri';
import { nextLineDirtyState } from '@/components/ssh/sshTerminalLine';
import type {
  NookiConfig,
  SshPtySessionInfo,
  SshPtySessionsChangedEvent,
} from '@/types';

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
  const dirtyLinesRef = useRef<Map<string, boolean>>(new Map());

  const transport = useMemo<TerminalTransport>(
    () => ({
      outputEventName: 'nooki:ssh-terminal-output',
      attach: (sessionId) => api.sshTerminalAttachSession(sessionId),
      write: (sessionId, data) => {
        const dirty = dirtyLinesRef.current;
        dirty.set(sessionId, nextLineDirtyState(dirty.get(sessionId) ?? false, data));
        return api.sshTerminalWrite(sessionId, data);
      },
      resize: (sessionId, cols, rows) => api.sshTerminalResize(sessionId, cols, rows),
      clearScrollback: (sessionId) => api.sshTerminalClearScrollback(sessionId),
    }),
    []
  );

  const { effectiveTheme, effectivePreset, systemDark } = useAppearance();
  const isDark = resolveTerminalIsDark(
    effectiveTheme,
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

  const cdHere = useCallback(
    async (sessionId: string, path: string) => {
      try {
        await api.sshTerminalCd(sessionId, path);
        dirtyLinesRef.current.set(sessionId, false);
      } catch (e) {
        onToast(String(e));
      }
    },
    [onToast]
  );

  // Synchronize remote shell cwd with active Finder folder when enabled (opt-in).
  // Skipped while the user has a half-typed command line, to never append the
  // path to (and submit) an unfinished command.
  useEffect(() => {
    if (!syncCwd || !activeId || !currentPath) return;
    if (lastSyncedPathRef.current === currentPath) return;
    if (dirtyLinesRef.current.get(activeId)) return;
    lastSyncedPathRef.current = currentPath;
    void cdHere(activeId, currentPath);
  }, [syncCwd, activeId, currentPath, cdHere]);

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
            disabled={!activeId || !currentPath}
            onClick={() => {
              if (activeId && currentPath) {
                lastSyncedPathRef.current = currentPath;
                void cdHere(activeId, currentPath);
              }
            }}
            title="Aller dans le dossier courant (cd)"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border cursor-pointer text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <CornerDownRight className="w-3 h-3" />
            cd ici
          </button>
          <button
            type="button"
            onClick={onToggleSyncCwd}
            title="Synchroniser automatiquement le dossier courant avec le terminal (ignoré si une commande est en cours de saisie)"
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
          transport={transport}
          isDark={isDark}
          themePreset={effectivePreset}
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
