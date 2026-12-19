import { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type { ConflictChoice, GitConflictFile } from '@/types';

interface ConflictResolutionModalProps {
  open: boolean;
  repoId: string;
  conflicts: GitConflictFile[];
  onClose: () => void;
  onResolved: () => void;
}

export function ConflictResolutionModal({
  open,
  repoId,
  conflicts,
  onClose,
  onResolved,
}: ConflictResolutionModalProps) {
  const { t } = useI18n();
  const [remaining, setRemaining] = useState<GitConflictFile[]>(conflicts);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setRemaining(conflicts);
      setBusy(false);
      setError(null);
    }
  }, [open, repoId, conflicts]);

  const list = remaining;
  const active = list[0];

  const resolveCurrent = async (choice: ConflictChoice) => {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      await api.gitResolveConflict(repoId, active.path, choice);
      const next = list.slice(1);
      setRemaining(next);
      if (next.length === 0) {
        onResolved();
        onClose();
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t.conflicts.title} maxWidthClass="w-[780px]">
      <div className="p-6 space-y-4 overflow-y-auto scroller">
        <p className="text-sm text-[var(--text-secondary)]">{t.conflicts.subtitle}</p>

        {!active ? (
          <div className="py-8 text-center text-sm text-[var(--status-success)] flex items-center justify-center gap-2">
            <CheckCircle2 className="w-5 h-5" />
            {t.conflicts.allResolved}
          </div>
        ) : (
          <>
            <div className="text-xs font-mono px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] text-[var(--accent)]">
              {active.path} ({list.length})
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[var(--status-success)]">
                  {t.conflicts.ours}
                </div>
                <pre
                  className="h-64 overflow-auto scroller p-3 rounded-xl border text-xs font-mono bg-[var(--bg-canvas)] whitespace-pre-wrap"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {active.ours}
                </pre>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-[var(--accent)]">
                  {t.conflicts.theirs}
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
              <div className="text-xs px-3 py-2 rounded-lg border text-[var(--status-danger)]" style={{ borderColor: 'var(--status-danger)' }}>
                {error}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => void resolveCurrent('ours')}
                className="px-3.5 py-2 rounded-xl text-xs font-medium border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {t.conflicts.ours}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void resolveCurrent('theirs')}
                className="px-3.5 py-2 rounded-xl text-xs font-medium border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {t.conflicts.theirs}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void resolveCurrent('both')}
                className="px-3.5 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {t.conflicts.both}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
