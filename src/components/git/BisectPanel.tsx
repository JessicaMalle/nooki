import { useEffect, useState } from 'react';
import {
  Bug,
  CheckCircle2,
  Loader2,
  Search,
  SkipForward,
  ThumbsDown,
  ThumbsUp,
  XCircle,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/tauri';
import type { BisectState, BisectVerdict, CommitInfo } from '@/types';

interface BisectStartModalProps {
  open: boolean;
  spaceId: string;
  commits: CommitInfo[];
  initialGoodHash?: string | null;
  onClose: () => void;
  onStarted: (state: BisectState) => void;
}

export function BisectStartModal({
  open,
  spaceId,
  commits,
  initialGoodHash,
  onClose,
  onStarted,
}: BisectStartModalProps) {
  const [badRef, setBadRef] = useState('HEAD');
  const [goodRef, setGoodRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setBadRef(commits[0]?.hash ?? 'HEAD');
      setGoodRef(initialGoodHash ?? commits[Math.min(5, commits.length - 1)]?.hash ?? '');
      setError(null);
    }
  }, [open, commits, initialGoodHash]);

  const handleStart = async () => {
    if (!badRef.trim() || !goodRef.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const state = await api.gitBisectStart(badRef.trim(), goodRef.trim(), spaceId);
      onStarted(state);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Trouver un bug (Git Bisect)" maxWidth="max-w-lg">
      <div className="p-5 flex flex-col gap-4">
        <p className="text-xs text-[var(--text-secondary)]">
          Git va tester automatiquement le commit du milieu entre un commit où le bug est présent
          (<strong>Mauvais</strong>) et un commit plus ancien où tout fonctionnait (<strong>Bon</strong>).
        </p>

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-[var(--status-danger)]">
            Commit mauvais (le bug est présent)
          </label>
          <select
            value={badRef}
            onChange={(e) => setBadRef(e.target.value)}
            className="h-9 px-3 rounded-xl border text-xs bg-[var(--bg-surface)] outline-none font-mono"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {commits.map((c) => (
              <option key={c.hash} value={c.hash}>
                {c.short_hash} — {c.message.slice(0, 60)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-semibold text-[var(--status-success)]">
            Commit bon (le bug n&apos;existait pas encore)
          </label>
          <select
            value={goodRef}
            onChange={(e) => setGoodRef(e.target.value)}
            className="h-9 px-3 rounded-xl border text-xs bg-[var(--bg-surface)] outline-none font-mono"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {commits.map((c) => (
              <option key={c.hash} value={c.hash}>
                {c.short_hash} — {c.message.slice(0, 60)}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <div
            className="text-xs px-3 py-2 rounded-xl border text-[var(--status-danger)]"
            style={{ borderColor: 'var(--status-danger)' }}
          >
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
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
            disabled={busy || !badRef || !goodRef || badRef === goodRef}
            onClick={() => void handleStart()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            Démarrer Bisect
          </button>
        </div>
      </div>
    </Modal>
  );
}

interface BisectBannerProps {
  state: BisectState;
  busy: boolean;
  onMark: (verdict: BisectVerdict) => void;
  onReset: () => void;
  onInspectCommit: (commit: CommitInfo) => void;
}

export function BisectBanner({
  state,
  busy,
  onMark,
  onReset,
  onInspectCommit,
}: BisectBannerProps) {
  if (!state.active) return null;

  if (state.culprit) {
    return (
      <div
        className="px-4 py-3 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
        style={{
          backgroundColor: 'rgba(21, 128, 61, 0.08)',
          borderColor: 'rgba(21, 128, 61, 0.32)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <CheckCircle2 className="w-4 h-4 text-[var(--status-success)] shrink-0" />
          <div className="min-w-0 text-xs">
            <span className="font-semibold text-[var(--status-success)]">
              Commit coupable trouvé :
            </span>{' '}
            <code className="font-mono font-semibold text-[var(--accent)]">
              {state.culprit.short_hash}
            </code>{' '}
            <span className="font-medium">{state.culprit.message}</span>{' '}
            <span className="text-[var(--text-muted)]">({state.culprit.author})</span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onInspectCommit(state.culprit!)}
            className="h-7 px-2.5 rounded-lg border text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Inspecter le diff
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onReset}
            className="h-7 px-3 rounded-lg text-[11px] font-semibold text-white cursor-pointer disabled:opacity-45"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            Terminer Bisect
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
      style={{
        backgroundColor: 'rgba(139, 92, 246, 0.08)',
        borderColor: 'rgba(139, 92, 246, 0.28)',
      }}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <Bug className="w-4 h-4 text-[var(--accent)] shrink-0" />
        <div className="min-w-0 text-xs">
          <span className="font-semibold text-[var(--accent)]">Bisect en cours</span>
          {state.steps_remaining !== null && (
            <span className="text-[var(--text-muted)]">
              {' '}
              · ~{state.steps_remaining} étape{state.steps_remaining > 1 ? 's' : ''}
            </span>
          )}
          <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
            Commit testé :{' '}
            <code className="font-mono text-[var(--accent)]">{state.current_short_hash}</code> —{' '}
            {state.current_message}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={busy}
          onClick={() => onMark('good')}
          className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
          style={{ backgroundColor: 'var(--status-success)' }}
        >
          <ThumbsUp className="w-3 h-3" />
          Bon
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onMark('bad')}
          className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
          style={{ backgroundColor: 'var(--status-danger)' }}
        >
          <ThumbsDown className="w-3 h-3" />
          Mauvais
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onMark('skip')}
          className="h-7 px-2.5 rounded-lg border text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <SkipForward className="w-3 h-3" />
          Ignorer
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onReset}
          className="h-7 px-2.5 rounded-lg border text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--status-danger)] bg-[var(--bg-surface)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <XCircle className="w-3 h-3" />
          Arrêter
        </button>
      </div>
    </div>
  );
}
