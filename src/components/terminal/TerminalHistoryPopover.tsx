import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, History, Play, Search, Trash2, X } from 'lucide-react';
import { api } from '@/lib/tauri';
import type { TerminalHistoryEntry } from '@/types';

type SortMode = 'recent' | 'frequent';

interface TerminalHistoryPopoverProps {
  spaceId: string;
  spaceName: string;
  canInsert: boolean;
  canRunDirectly: boolean;
  onInsertCommand: (command: string) => void;
  onRunCommand: (command: string) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

function formatRelativeTimestamp(ts: number | null): string | null {
  if (!ts || ts <= 0) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, nowSec - ts);
  if (diff < 60) return "à l'instant";
  if (diff < 3600) return `il y a ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `il y a ${Math.floor(diff / 3600)} h`;
  if (diff < 86400 * 7) return `il y a ${Math.floor(diff / 86400)} j`;
  return new Date(ts * 1000).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
  });
}

export function TerminalHistoryPopover({
  spaceId,
  spaceName,
  canInsert,
  canRunDirectly,
  onInsertCommand,
  onRunCommand,
  onClose,
  onToast,
}: TerminalHistoryPopoverProps) {
  const [entries, setEntries] = useState<TerminalHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [confirmClear, setConfirmClear] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.terminalListHistory(spaceId, 300);
      setEntries(list);
    } catch (err) {
      onToast(String(err));
    } finally {
      setLoading(false);
    }
  }, [spaceId, onToast]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, []);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const base = needle
      ? entries.filter((item) => item.command.toLowerCase().includes(needle))
      : entries;
    if (sortMode === 'frequent') {
      return [...base].sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return (b.last_used_at ?? 0) - (a.last_used_at ?? 0);
      });
    }
    return base;
  }, [entries, query, sortMode]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, sortMode]);

  useEffect(() => {
    if (selectedIndex >= filtered.length && filtered.length > 0) {
      setSelectedIndex(filtered.length - 1);
    }
  }, [filtered.length, selectedIndex]);

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(`[data-hist-idx="${selectedIndex}"]`);
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  const handleDeleteEntry = async (command: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await api.terminalDeleteHistoryEntry(spaceId, command);
      setEntries((prev) => prev.filter((item) => item.command !== command));
    } catch (err) {
      onToast(String(err));
    }
  };

  const handleClearAll = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    try {
      await api.terminalClearHistory(spaceId);
      setEntries([]);
      setConfirmClear(false);
      onToast(`Historique terminal de ${spaceName} vidé`);
    } catch (err) {
      onToast(String(err));
    }
  };

  return (
    <div
      role="dialog"
      aria-label={`Historique terminal du projet ${spaceName}`}
      className="absolute right-0 top-8 z-40 w-[min(430px,calc(100vw-24px))] rounded-xl border shadow-2xl flex flex-col overflow-hidden text-xs select-text"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {/* Compact Header */}
      <div
        className="px-3 py-2 border-b flex items-center justify-between gap-2"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <History className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <span className="font-semibold truncate">Historique · {spaceName}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div
            role="group"
            aria-label="Tri de l'historique"
            className="inline-flex items-center p-0.5 rounded-lg border text-[10.5px]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <button
              type="button"
              aria-pressed={sortMode === 'recent'}
              onClick={() => setSortMode('recent')}
              className={`px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                sortMode === 'recent'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              Récentes
            </button>
            <button
              type="button"
              aria-pressed={sortMode === 'frequent'}
              onClick={() => setSortMode('frequent')}
              className={`px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                sortMode === 'frequent'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              Fréquentes
            </button>
          </div>

          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearAll()}
              onBlur={() => setConfirmClear(false)}
              title="Vider l'historique terminal de ce projet"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-medium transition-colors cursor-pointer ${
                confirmClear
                  ? 'bg-[var(--status-danger)] text-white'
                  : 'text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
              <span>{confirmClear ? 'Confirmer ?' : 'Vider'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter Input */}
      <div
        className="px-2.5 py-2 border-b flex items-center gap-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && filtered.length > 0) {
              e.preventDefault();
              setSelectedIndex((idx) => (idx + 1) % filtered.length);
            } else if (e.key === 'ArrowUp' && filtered.length > 0) {
              e.preventDefault();
              setSelectedIndex((idx) => (idx - 1 + filtered.length) % filtered.length);
            } else if (e.key === 'Enter' && filtered[selectedIndex]) {
              e.preventDefault();
              const chosen = filtered[selectedIndex].command;
              if ((e.metaKey || e.ctrlKey) && canRunDirectly) {
                onRunCommand(chosen);
              } else if (canInsert) {
                onInsertCommand(chosen);
              }
            }
          }}
          placeholder="Filtrer les commandes de ce projet…"
          aria-label="Filtrer les commandes du projet"
          className="flex-1 bg-transparent outline-none text-xs placeholder:text-[var(--text-muted)]"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              searchInputRef.current?.focus();
            }}
            aria-label="Effacer le filtre"
            className="p-0.5 rounded hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer"
          >
            <X className="w-3 h-3" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Command List */}
      <div ref={listRef} className="max-h-72 overflow-y-auto scroller p-1.5 space-y-0.5">
        {loading ? (
          <div className="py-6 text-center text-[11px] text-[var(--text-muted)]">
            Chargement de l&apos;historique du projet…
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-3 py-6 text-center space-y-1">
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              {entries.length === 0
                ? `Aucune commande enregistrée pour ${spaceName}`
                : 'Aucune commande ne correspond au filtre'}
            </p>
            {entries.length === 0 && (
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                Tape tes commandes normalement dans le shell : l&apos;historique est isolé par
                projet (partagé avec <kbd className="font-mono">↑</kbd> et{' '}
                <kbd className="font-mono">Ctrl+R</kbd>, stocké hors Git).
              </p>
            )}
          </div>
        ) : (
          filtered.map((item, idx) => {
            const active = idx === selectedIndex;
            const relTime = formatRelativeTimestamp(item.last_used_at);
            return (
              <div
                key={item.command}
                data-hist-idx={idx}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg transition-colors ${
                  active ? 'bg-[var(--bg-elevated)]' : 'hover:bg-[var(--bg-elevated)]/60'
                }`}
              >
                <button
                  type="button"
                  disabled={!canInsert}
                  onClick={() => onInsertCommand(item.command)}
                  title="Insérer dans le prompt actif (Entrée)"
                  className="flex-1 min-w-0 text-left cursor-pointer disabled:opacity-50"
                >
                  <code className="block font-mono text-[11.5px] text-[var(--text-primary)] line-clamp-2 break-all">
                    {item.command}
                  </code>
                  {(item.count > 1 || relTime) && (
                    <span className="mt-0.5 flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
                      {item.count > 1 && (
                        <span className="font-mono font-semibold text-[var(--accent)]">
                          ×{item.count}
                        </span>
                      )}
                      {relTime && <span>{relTime}</span>}
                    </span>
                  )}
                </button>

                <div className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover:opacity-100">
                  <button
                    type="button"
                    disabled={!canRunDirectly}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRunCommand(item.command);
                    }}
                    title={
                      canRunDirectly
                        ? 'Exécuter maintenant (⌘+Entrée)'
                        : 'Un processus tourne déjà dans cet onglet — utilise Insérer ou ouvre un nouvel onglet (+)'
                    }
                    aria-label={`Exécuter ${item.command}`}
                    className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface)] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Play className="w-3 h-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => void handleDeleteEntry(item.command, e)}
                    title="Retirer cette commande de l'historique du projet"
                    aria-label={`Supprimer ${item.command} de l'historique`}
                    className="w-6 h-6 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-surface)] cursor-pointer"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Subtle Footer Hint */}
      <div
        className="px-3 py-1.5 border-t flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <span className="inline-flex items-center gap-1">
          <CornerDownLeft className="w-2.5 h-2.5" aria-hidden="true" />
          <span>Entrée : insérer · ⌘Entrée : lancer</span>
        </span>
        <span>Privé · hors Git</span>
      </div>
    </div>
  );
}
