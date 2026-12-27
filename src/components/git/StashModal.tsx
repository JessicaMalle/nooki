import { useCallback, useEffect, useState } from 'react';
import { Archive, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/tauri';
import type { GitOpOutcome, StashEntry } from '@/types';

interface StashModalProps {
  open: boolean;
  spaceId: string;
  hasLocalChanges: boolean;
  onClose: () => void;
  onChanged: (toastMsg: string, outcome?: GitOpOutcome) => void;
}

export function StashModal({
  open,
  spaceId,
  hasLocalChanges,
  onClose,
  onChanged,
}: StashModalProps) {
  const [stashes, setStashes] = useState<StashEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [includeUntracked, setIncludeUntracked] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.gitListStashes(spaceId);
      setStashes(list);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [spaceId]);

  useEffect(() => {
    if (open) {
      setMessage('');
      void load();
    }
  }, [open, load]);

  const handleCreate = async () => {
    setBusy(true);
    setError(null);
    try {
      const msg = await api.gitCreateStash({
        message: message.trim() || null,
        includeUntracked,
        spaceId,
      });
      setMessage('');
      onChanged(msg);
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleApply = async (index: number, pop: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await api.gitApplyStash(index, pop, spaceId);
      onChanged(outcome.message, outcome);
      if (outcome.status === 'conflict') {
        onClose();
      } else {
        await load();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleDrop = async (index: number) => {
    setBusy(true);
    setError(null);
    try {
      const msg = await api.gitDropStash(index, spaceId);
      onChanged(msg);
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Stash (mettre de côté)" maxWidth="max-w-lg">
      <div className="p-5 flex flex-col gap-4 max-h-[75vh] overflow-hidden">
        {hasLocalChanges && (
          <div
            className="rounded-xl border p-3.5 flex flex-col gap-2.5"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="text-xs font-semibold">Mettre de côté les modifications en cours</div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Note optionnelle (ex. WIP refactor)…"
                className="flex-1 h-8 px-2.5 rounded-lg border text-xs bg-[var(--bg-surface)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCreate()}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold text-white disabled:opacity-45 cursor-pointer shrink-0"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
                Stash
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeUntracked}
                onChange={(e) => setIncludeUntracked(e.target.checked)}
              />
              <span>Inclure les nouveaux fichiers non suivis (-u)</span>
            </label>
          </div>
        )}

        {error && (
          <div
            className="text-xs px-3 py-2 rounded-xl border text-[var(--status-danger)]"
            style={{ borderColor: 'var(--status-danger)' }}
          >
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto scroller flex flex-col gap-1.5">
          {loading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
              Chargement…
            </div>
          ) : stashes.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              Aucun stash enregistré sur ce dépôt.
            </div>
          ) : (
            stashes.map((s) => (
              <div
                key={s.reference}
                className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium truncate">{s.message}</div>
                  <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-0.5">
                    {s.reference} · {s.date_relative}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleApply(s.index, true)}
                    title="Restaurer et retirer de la pile (pop)"
                    className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                    style={{ backgroundColor: 'var(--accent-strong)' }}
                  >
                    <RotateCcw className="w-3 h-3" />
                    Pop
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleApply(s.index, false)}
                    title="Appliquer en gardant dans la pile"
                    className="h-7 px-2 rounded-lg border text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] cursor-pointer disabled:opacity-45"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    Appliquer
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDrop(s.index)}
                    title="Supprimer ce stash"
                    aria-label={`Supprimer ${s.reference}`}
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-surface)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
