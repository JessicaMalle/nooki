import { useEffect, useState } from 'react';
import {
  CheckSquare,
  Globe,
  Loader2,
  Moon,
  RefreshCw,
  Search,
  Server,
  Zap,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useModules } from '@/context/ModulesContext';
import { api } from '@/lib/tauri';
import type { SpaceEntry, UniversalSearchHit } from '@/types';

interface UniversalCommandPaletteProps {
  open: boolean;
  spaces: SpaceEntry[];
  onClose: () => void;
  onSelectHit: (hit: UniversalSearchHit) => void;
  onSelectSpace: (spaceId: string) => void;
  onAction: (action: 'sanctuary_zen' | 'quick_capture' | 'tasks' | 'forge' | 'ssh' | 'reindex') => void;
}

export function UniversalCommandPalette({
  open,
  spaces,
  onClose,
  onSelectHit,
  onSelectSpace,
  onAction,
}: UniversalCommandPaletteProps) {
  const modules = useModules();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<UniversalSearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setHits([]);
      return;
    }
    const q = query.trim();
    if (!q) {
      setHits([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api
        .universalSearch(q, 24)
        .then((res) => {
          if (!cancelled) setHits(res);
        })
        .catch(() => {
          if (!cancelled) setHits([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const quickSpaces = spaces.filter((s) =>
    query.trim() ? s.name.toLowerCase().includes(query.trim().toLowerCase()) : true
  );

  return (
    <Modal open={open} onClose={onClose} title="Nooki — Recherche & Commandes (⌘K)" maxWidth="max-w-xl">
      <div className="p-4 flex flex-col gap-3">
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Chercher un projet, une page doc, une note, une pensée du Sas…"
            className="w-full pl-10 pr-10 py-2.5 rounded-xl border text-sm bg-[var(--bg-elevated)] outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          {loading && (
            <Loader2 className="w-4 h-4 animate-spin absolute right-3.5 top-1/2 -translate-y-1/2 text-[var(--accent)]" />
          )}
        </div>

        <div className="max-h-96 overflow-y-auto scroller flex flex-col gap-3">
          {/* Quick Actions when empty */}
          {!query.trim() && (
            <div className="flex flex-col gap-1">
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Actions rapides
              </div>
              {modules.sanctuary && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onAction('quick_capture');
                      onClose();
                    }}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5 text-[var(--accent)]" />
                    Capture rapide flottante (Pensée / Tâche)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onAction('sanctuary_zen');
                      onClose();
                    }}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                  >
                    <Moon className="w-3.5 h-3.5 text-[var(--accent)]" />
                    Ouvrir le Sas de décharge en fenêtre Zen
                  </button>
                </>
              )}
              {modules.tasks && (
                <button
                  type="button"
                  onClick={() => {
                    onAction('tasks');
                    onClose();
                  }}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Afficher toutes mes tâches
                </button>
              )}
              {modules.ssh && (
                <button
                  type="button"
                  onClick={() => {
                    onAction('ssh');
                    onClose();
                  }}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Ouvrir Serveurs & SSH (SFTP Finder)
                </button>
              )}
              {modules.forge && (
                <button
                  type="button"
                  onClick={() => {
                    onAction('forge');
                    onClose();
                  }}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                >
                  <Globe className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Ouvrir la Forge (GitNook & GitHub)
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onAction('reindex');
                  onClose();
                }}
                className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                Reconstruire l'index de recherche FTS5
              </button>
            </div>
          )}

          {/* Direct Space Jumps */}
          {quickSpaces.length > 0 && !query.trim() && (
            <div className="flex flex-col gap-1">
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Espaces ({quickSpaces.length})
              </div>
              {quickSpaces.slice(0, 10).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    onSelectSpace(s.id);
                    onClose();
                  }}
                  className="flex items-center justify-between px-3 py-2 rounded-xl text-xs hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                >
                  <span className="flex items-center gap-2 font-medium truncate">
                    <span>{s.emoji || (s.kind === 'project' ? '📚' : s.kind === 'sanctuary' ? '🔮' : '📓')}</span>
                    {s.name}
                  </span>
                  <span className="text-[10px] uppercase text-[var(--text-muted)]">{s.kind}</span>
                </button>
              ))}
            </div>
          )}

          {/* FTS5 Search Results */}
          {query.trim() && (
            <div className="flex flex-col gap-1">
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Résultats FTS5 ({hits.length})
              </div>
              {hits.length === 0 && !loading ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  Aucun résultat pour « {query} »
                </div>
              ) : (
                hits.map((h, i) => (
                  <button
                    key={`${h.space_id}:${h.rel_path ?? 'space'}:${i}`}
                    type="button"
                    onClick={() => {
                      onSelectHit(h);
                      onClose();
                    }}
                    className="flex flex-col gap-0.5 px-3 py-2 rounded-xl hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold flex items-center gap-1.5 truncate">
                        <span>{h.icon}</span>
                        {h.title}
                      </span>
                      <span className="text-[10px] text-[var(--accent)] shrink-0">
                        {h.space_name} · {h.kind}
                      </span>
                    </div>
                    {h.snippet && (
                      <div className="text-[11px] text-[var(--text-muted)] truncate">{h.snippet}</div>
                    )}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
