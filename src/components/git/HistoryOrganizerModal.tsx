import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  GripVertical,
  Loader2,
  Merge,
  PenLine,
  Trash2,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/tauri';
import type { CommitInfo, GitOpOutcome, RewriteAction, RewritePlanEntry } from '@/types';

interface HistoryOrganizerModalProps {
  open: boolean;
  spaceId: string;
  commits: CommitInfo[];
  hasDirtyWorktree: boolean;
  onClose: () => void;
  onApplied: (outcome: GitOpOutcome, rewrotePushed: boolean) => void;
}

interface EditableRow {
  hash: string;
  shortHash: string;
  originalMessage: string;
  author: string;
  dateRelative: string;
  isPushed: boolean;
  action: RewriteAction;
  message: string;
}

export function HistoryOrganizerModal({
  open,
  spaceId,
  commits,
  hasDirtyWorktree,
  onClose,
  onApplied,
}: HistoryOrganizerModalProps) {
  const [includePushed, setIncludePushed] = useState(false);
  const [autostash, setAutostash] = useState(hasDirtyWorktree);
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [baseCommit, setBaseCommit] = useState<string | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const localCount = useMemo(
    () => commits.filter((c) => !c.is_pushed).length,
    [commits]
  );

  // Build chronological (oldest -> newest) editable slice from newest-first `commits`
  useEffect(() => {
    if (!open) return;
    setError(null);
    setAutostash(hasDirtyWorktree);

    let sliceCount = 0;
    if (includePushed) {
      sliceCount = Math.min(commits.length, 20);
    } else {
      for (const c of commits) {
        if (!c.is_pushed) sliceCount++;
        else break;
      }
    }

    const newestFirstSlice = commits.slice(0, sliceCount);
    const parentCommit = commits[sliceCount]?.hash ?? null;
    setBaseCommit(parentCommit);

    const chronological = [...newestFirstSlice].reverse().map<EditableRow>((c) => ({
      hash: c.hash,
      shortHash: c.short_hash,
      originalMessage: c.message,
      author: c.author,
      dateRelative: c.date_relative,
      isPushed: c.is_pushed,
      action: 'pick',
      message: c.message,
    }));
    setRows(chronological);
  }, [open, commits, includePushed, hasDirtyWorktree]);

  useEffect(() => {
    if (!open) {
      setIncludePushed(false);
      setDragIdx(null);
      setError(null);
    }
  }, [open]);

  const moveRow = (from: number, to: number) => {
    if (to < 0 || to >= rows.length || from === to) return;
    setRows((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      // Guard: first non-dropped commit cannot be squash
      const firstKept = next.findIndex((r) => r.action !== 'drop');
      if (firstKept >= 0 && next[firstKept].action === 'squash') {
        next[firstKept] = { ...next[firstKept], action: 'pick' };
      }
      return next;
    });
  };

  const updateRow = (idx: number, patch: Partial<EditableRow>) => {
    setRows((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, ...patch } : row))
    );
  };

  const firstKeptIndex = useMemo(
    () => rows.findIndex((r) => r.action !== 'drop'),
    [rows]
  );

  const summary = useMemo(() => {
    const reworded = rows.filter((r) => r.action === 'reword').length;
    const squashed = rows.filter((r) => r.action === 'squash').length;
    const dropped = rows.filter((r) => r.action === 'drop').length;
    return { reworded, squashed, dropped };
  }, [rows]);

  const handleApply = async () => {
    if (rows.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const entries: RewritePlanEntry[] = rows.map((r) => ({
        hash: r.hash,
        action: r.action,
        message:
          r.action === 'reword' || r.action === 'squash'
            ? r.message.trim() || null
            : null,
      }));
      const outcome = await api.gitRewriteHistory({
        baseCommit,
        entries,
        autostash,
        spaceId,
      });
      const touchedPushed = rows.some((r) => r.isPushed);
      onApplied(outcome, touchedPushed);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Organiser les commits"
      maxWidthClass="w-[740px]"
    >
      <div className="p-5 flex flex-col gap-4 max-h-[82vh] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[var(--text-secondary)]">
            Glisse-dépose ou utilise les flèches pour réordonner (du plus ancien en haut au plus
            récent en bas).
          </p>
          <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includePushed}
              onChange={(e) => setIncludePushed(e.target.checked)}
            />
            <span>Inclure les commits déjà poussés</span>
          </label>
        </div>

        {includePushed && (
          <div
            className="rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2.5"
            style={{
              backgroundColor: 'rgba(217, 119, 6, 0.08)',
              borderColor: 'rgba(217, 119, 6, 0.35)',
              color: 'var(--status-warning)',
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Modifier des commits déjà poussés réécrit l&apos;historique distant. Il faudra ensuite
              utiliser <strong>Force Push sécurisé (--force-with-lease)</strong>.
            </span>
          </div>
        )}

        {rows.length === 0 ? (
          <div
            className="rounded-xl border p-6 text-center text-xs text-[var(--text-muted)] flex flex-col items-center gap-2"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <span>
              {localCount === 0
                ? 'Aucun commit local non poussé à organiser.'
                : 'Aucun commit disponible.'}
            </span>
            {localCount === 0 && commits.length > 0 && !includePushed && (
              <button
                type="button"
                onClick={() => setIncludePushed(true)}
                className="text-[var(--accent)] font-medium hover:underline cursor-pointer"
              >
                Afficher les commits déjà poussés
              </button>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto scroller flex flex-col gap-2 pr-1">
            {rows.map((row, idx) => {
              const canSquash = idx > firstKeptIndex && firstKeptIndex !== -1;
              const isDropped = row.action === 'drop';
              return (
                <div
                  key={row.hash}
                  draggable
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIdx !== null && dragIdx !== idx) {
                      moveRow(dragIdx, idx);
                    }
                    setDragIdx(null);
                  }}
                  onDragEnd={() => setDragIdx(null)}
                  className={`rounded-xl border p-3 transition-colors ${
                    isDropped ? 'opacity-55' : ''
                  }`}
                  style={{
                    backgroundColor:
                      dragIdx === idx ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center gap-2">
                    <GripVertical
                      className="w-4 h-4 text-[var(--text-muted)] cursor-grab shrink-0"
                      aria-hidden="true"
                    />

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveRow(idx, idx - 1)}
                        title="Monter"
                        aria-label="Monter le commit"
                        className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === rows.length - 1}
                        onClick={() => moveRow(idx, idx + 1)}
                        title="Descendre"
                        aria-label="Descendre le commit"
                        className="w-6 h-6 rounded-md flex items-center justify-center hover:bg-[var(--bg-surface)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-[var(--accent)] shrink-0">
                          {row.shortHash}
                        </span>
                        <span
                          className={`text-xs font-medium truncate ${
                            isDropped ? 'line-through' : ''
                          }`}
                        >
                          {row.originalMessage}
                        </span>
                        {row.isPushed && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--bg-surface)] text-[var(--text-muted)] shrink-0">
                            poussé
                          </span>
                        )}
                      </div>
                      <div className="text-[10.5px] text-[var(--text-muted)] font-mono">
                        {row.author} · {row.dateRelative}
                      </div>
                    </div>

                    <select
                      aria-label={`Action pour ${row.shortHash}`}
                      value={row.action}
                      onChange={(e) =>
                        updateRow(idx, { action: e.target.value as RewriteAction })
                      }
                      className="h-8 px-2 rounded-lg border text-xs bg-[var(--bg-surface)] text-[var(--text-primary)] outline-none shrink-0"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <option value="pick">Garder</option>
                      <option value="reword">Renommer</option>
                      <option value="squash" disabled={!canSquash}>
                        Fusionner ↑
                      </option>
                      <option value="drop">Supprimer</option>
                    </select>
                  </div>

                  {(row.action === 'reword' || row.action === 'squash') && (
                    <div className="mt-2.5 pl-6 flex items-center gap-2">
                      {row.action === 'reword' ? (
                        <PenLine className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      ) : (
                        <Merge className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      )}
                      <input
                        type="text"
                        value={row.message}
                        onChange={(e) => updateRow(idx, { message: e.target.value })}
                        placeholder={
                          row.action === 'squash'
                            ? 'Nouveau message combiné (optionnel : laisse vide pour garder celui du dessus)'
                            : 'Nouveau message du commit…'
                        }
                        className="flex-1 h-8 px-2.5 rounded-lg border text-xs bg-[var(--bg-surface)] outline-none"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                    </div>
                  )}

                  {isDropped && (
                    <div className="mt-1.5 pl-6 flex items-center gap-1.5 text-[11px] text-[var(--status-danger)]">
                      <Trash2 className="w-3 h-3" />
                      <span>Ce commit et ses modifications seront retirés de la branche.</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {hasDirtyWorktree && (
          <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autostash}
              onChange={(e) => setAutostash(e.target.checked)}
            />
            <span>
              Mettre automatiquement de côté mes modifications locales pendant l&apos;opération
              (--autostash)
            </span>
          </label>
        )}

        {error && (
          <div
            className="text-xs px-3 py-2 rounded-xl border text-[var(--status-danger)]"
            style={{ borderColor: 'var(--status-danger)' }}
          >
            {error}
          </div>
        )}

        <div
          className="flex items-center justify-between gap-3 pt-3 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="text-[11px] text-[var(--text-muted)]">
            {rows.length} commit(s)
            {summary.reworded > 0 && ` · ${summary.reworded} renommé(s)`}
            {summary.squashed > 0 && ` · ${summary.squashed} fusionné(s)`}
            {summary.dropped > 0 && ` · ${summary.dropped} supprimé(s)`}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border text-xs cursor-pointer hover:bg-[var(--bg-elevated)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={busy || rows.length === 0}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Appliquer la réorganisation
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
