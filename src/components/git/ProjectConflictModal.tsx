import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/tauri';
import type { GitOpOutcome, ProjectConflictChoice, ProjectConflictFile } from '@/types';

interface ProjectConflictModalProps {
  open: boolean;
  spaceId: string;
  onClose: () => void;
  onResolved: (outcome?: GitOpOutcome) => void;
}

export function ProjectConflictModal({
  open,
  spaceId,
  onClose,
  onResolved,
}: ProjectConflictModalProps) {
  const [conflicts, setConflicts] = useState<ProjectConflictFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.gitGetProjectConflicts(spaceId);
      setConflicts(list);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [spaceId]);

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open, load]);

  const active = conflicts[0];

  const handleResolve = async (choice: ProjectConflictChoice) => {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      await api.gitResolveProjectConflict(active.path, choice, spaceId);
      const remaining = conflicts.slice(1);
      setConflicts(remaining);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleContinue = async () => {
    setBusy(true);
    setError(null);
    try {
      const outcome = await api.gitContinueOperation(spaceId);
      onResolved(outcome);
      if (outcome.status === 'conflict') {
        await load();
      } else {
        onClose();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Résoudre les conflits Git" maxWidthClass="w-[780px]">
      <div className="p-5 flex flex-col gap-4 max-h-[82vh] overflow-y-auto scroller">
        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
            Chargement des conflits…
          </div>
        ) : !active ? (
          <div className="py-6 flex flex-col items-center gap-3 text-center">
            <div className="flex items-center gap-2 text-sm font-medium text-[var(--status-success)]">
              <CheckCircle2 className="w-5 h-5" />
              Tous les conflits sont résolus !
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleContinue()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-45"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Continuer l&apos;opération Git
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-mono px-2.5 py-1 rounded-lg bg-[var(--bg-elevated)] text-[var(--accent)]">
                {active.path}
              </span>
              <span className="text-[var(--text-muted)]">
                {conflicts.length} fichier{conflicts.length > 1 ? 's' : ''} en conflit
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <div className="text-xs font-semibold text-[var(--status-success)]">
                  Notre version (Ours)
                </div>
                <pre
                  className="h-64 overflow-auto scroller p-3 rounded-xl border text-xs font-mono bg-[var(--bg-canvas)] whitespace-pre-wrap"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {active.ours}
                </pre>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="text-xs font-semibold text-[var(--accent)]">
                  Version entrante (Theirs)
                </div>
                <pre
                  className="h-64 overflow-auto scroller p-3 rounded-xl border text-xs font-mono bg-[var(--bg-canvas)] whitespace-pre-wrap"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {active.theirs}
                </pre>
              </div>
            </div>

            {error && (
              <div
                className="text-xs px-3 py-2 rounded-xl border text-[var(--status-danger)]"
                style={{ borderColor: 'var(--status-danger)' }}
              >
                {error}
              </div>
            )}

            <div
              className="flex flex-wrap justify-end gap-2 pt-3 border-t"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolve('ours')}
                className="px-3.5 py-2 rounded-xl text-xs font-medium border bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] cursor-pointer disabled:opacity-45"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Garder notre version
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolve('theirs')}
                className="px-3.5 py-2 rounded-xl text-xs font-medium border bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] cursor-pointer disabled:opacity-45"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Garder la version entrante
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolve('both')}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-45"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                Garder les deux
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
