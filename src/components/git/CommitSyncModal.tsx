import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  GitCommit,
  Loader2,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type { GitConflictFile, GitDocStatus } from '@/types';

type ActiveAction = 'idle' | 'committing' | 'pushing' | 'pulling';

interface CommitSyncModalProps {
  open: boolean;
  repoId: string;
  initialMessage?: string | null;
  onClose: () => void;
  onSynced: (toastMessage?: string) => void;
  onOpenConflicts: (conflicts: GitConflictFile[]) => void;
}

export function CommitSyncModal({
  open,
  repoId,
  initialMessage,
  onClose,
  onSynced,
  onOpenConflicts,
}: CommitSyncModalProps) {
  const { t } = useI18n();
  const [status, setStatus] = useState<GitDocStatus | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(t.gitModal.defaultMessage);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<ActiveAction>('idle');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const statusRequestRef = useRef(0);
  const actionRef = useRef<ActiveAction>('idle');

  const busy = action !== 'idle';
  const beginAction = (next: ActiveAction) => {
    if (actionRef.current !== 'idle') return false;
    actionRef.current = next;
    setAction(next);
    return true;
  };
  const updateAction = (next: ActiveAction) => {
    actionRef.current = next;
    setAction(next);
  };
  const endAction = () => updateAction('idle');

  const loadStatus = async (silent = false) => {
    const requestId = ++statusRequestRef.current;
    if (!silent) {
      setLoading(true);
      setStatus(null);
    }
    setError(null);
    try {
      const st = await api.gitDocStatus(repoId);
      if (requestId !== statusRequestRef.current) return;
      setStatus(st);
      const selectable = new Set(
        st.doc_changes.filter((c) => c.status !== 'conflict').map((c) => c.path)
      );
      if (!silent) {
        setSelected(selectable);
      } else {
        setSelected((previous) => new Set([...previous].filter((path) => selectable.has(path))));
      }
    } catch (e) {
      if (requestId === statusRequestRef.current) setError(String(e));
    } finally {
      if (!silent && requestId === statusRequestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setFeedback(null);
      setError(null);
      updateAction('idle');
      setMessage(initialMessage?.trim() || t.gitModal.defaultMessage);
      void loadStatus(false);
    } else {
      statusRequestRef.current += 1;
      setLoading(false);
      setStatus(null);
    }
    return () => {
      statusRequestRef.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, repoId]);

  const toggleFile = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleCommit = async (andPush: boolean) => {
    if (selected.size === 0 || !message.trim() || !beginAction('committing')) return;
    const count = selected.size;
    let commitCreated = false;
    let notified = false;
    setError(null);
    setFeedback(null);
    try {
      await api.gitCommitDocs(repoId, Array.from(selected), message.trim());
      commitCreated = true;
      let msg = t.gitModal.committedOk(count);
      if (andPush && status && status.remotes.length > 0) {
        updateAction('pushing');
        const res = await api.gitPushRepo(repoId, '__all__');
        if (!res.success) {
          throw new Error(`Commit créé, mais ${res.message}`);
        }
        msg = t.gitModal.committedAndPushed(count, res.message);
      }
      setFeedback(msg);
      setMessage(t.gitModal.defaultMessage);
      await loadStatus(true);
      notified = true;
      onSynced(msg);
    } catch (e) {
      if (commitCreated && !notified) {
        await loadStatus(true);
        onSynced();
      }
      setError(String(e));
    } finally {
      endAction();
    }
  };

  const handlePull = async () => {
    if (!beginAction('pulling')) return;
    let completed = 0;
    let notified = false;
    setError(null);
    setFeedback(null);
    try {
      const targets = status?.remotes.map((remote) => remote.name) ?? [];
      let resultMessage = '';
      for (const target of targets) {
        const res = await api.gitPullRepo(repoId, target);
        if (res.conflicts.length > 0) {
          if (completed > 0) {
            await loadStatus(true);
            if (!notified) {
              notified = true;
              onSynced();
            }
          }
          onOpenConflicts(res.conflicts);
          onClose();
          return;
        }
        if (!res.success) {
          await loadStatus(true);
          if (completed > 0 && !notified) {
            notified = true;
            onSynced();
          }
          setError(res.message);
          return;
        }
        completed += 1;
        resultMessage = res.message;
      }
      if (completed === 0) {
        setError(t.gitModal.noRemote);
        return;
      }
      setFeedback(resultMessage);
      await loadStatus(true);
      notified = true;
      onSynced(`Pull : ${resultMessage}`);
    } catch (e) {
      if (completed > 0 && !notified) {
        await loadStatus(true);
        onSynced();
      }
      setError(String(e));
    } finally {
      endAction();
    }
  };

  const handlePushOnly = async () => {
    if (!beginAction('pushing')) return;
    let notified = false;
    setError(null);
    setFeedback(null);
    try {
      const res = await api.gitPushRepo(repoId, '__all__');
      if (!res.success) {
        await loadStatus(true);
        notified = true;
        onSynced();
        setError(res.message);
        return;
      }
      setFeedback(res.message);
      await loadStatus(true);
      notified = true;
      onSynced(res.message);
    } catch (e) {
      if (!notified) {
        await loadStatus(true);
        onSynced();
      }
      setError(String(e));
    } finally {
      endAction();
    }
  };

  const actionLabel =
    action === 'committing'
      ? t.gitModal.committing
      : action === 'pushing'
        ? t.gitModal.pushing
        : action === 'pulling'
          ? t.gitModal.pulling
          : null;

  const totalAhead = status?.remotes.reduce((max, r) => Math.max(max, r.ahead), 0) ?? 0;
  const hasRemote = (status?.remotes.length ?? 0) > 0;

  return (
    <Modal open={open} onClose={onClose} title={t.gitModal.title} maxWidthClass="w-[500px]">
      <div className="p-5 space-y-4 overflow-y-auto scroller">
        {loading || (!status && !error) ? (
          <div className="py-8 flex items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
            {t.common.loading}
          </div>
        ) : !status ? (
          <div className="py-6 text-center space-y-3" role="alert">
            <p className="text-sm text-[var(--status-danger)] break-words">{error}</p>
            <button
              type="button"
              onClick={() => void loadStatus(false)}
              className="px-3 py-1.5 rounded-lg text-xs border bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {t.common.refresh}
            </button>
          </div>
        ) : !status.is_git_repo ? (
          <div className="py-6 text-center text-sm text-[var(--text-secondary)]">
            {t.gitModal.noGit}
          </div>
        ) : (
          <>
            {actionLabel && (
              <div
                className="flex items-center gap-2 px-3 py-2 rounded-xl border bg-[var(--accent-soft)] text-xs font-medium text-[var(--accent)]"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>{actionLabel}</span>
              </div>
            )}

            {feedback && !actionLabel && (
              <div
                className="flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium"
                style={{
                  borderColor: 'var(--status-success)',
                  backgroundColor: 'rgba(21, 128, 61, 0.1)',
                  color: 'var(--status-success)',
                }}
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{feedback}</span>
              </div>
            )}

            {error && !actionLabel && (
              <div
                className="flex items-start gap-2 px-3 py-2 rounded-xl border text-xs"
                style={{
                  borderColor: 'var(--status-danger)',
                  backgroundColor: 'rgba(185, 28, 28, 0.08)',
                  color: 'var(--status-danger)',
                }}
              >
                <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="break-words">{error}</span>
              </div>
            )}

            {status.conflicts.length > 0 && (
              <div
                className="flex items-center justify-between gap-3 p-3 rounded-xl border"
                style={{
                  borderColor: 'var(--status-danger)',
                  backgroundColor: 'rgba(185, 28, 28, 0.08)',
                }}
              >
                <div className="flex items-center gap-2 text-xs text-[var(--status-danger)] font-medium">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {t.gitModal.conflictBanner}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onOpenConflicts(status.conflicts);
                    onClose();
                  }}
                  className="px-3 py-1 rounded-lg text-xs font-medium text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--status-danger)' }}
                >
                  {t.gitModal.resolveConflicts}
                </button>
              </div>
            )}

            {status.code_dirty_count > 0 && (
              <div
                className="flex items-center gap-2 px-3 py-2 rounded-xl border text-xs bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <ShieldCheck className="w-4 h-4 text-[var(--status-success)] shrink-0" />
                {t.gitModal.codeDirtyNotice(status.code_dirty_count)}
              </div>
            )}

            {/* Modified doc pages */}
            <div>
              <div className="text-xs font-medium text-[var(--text-secondary)] mb-2">
                {t.gitModal.docChangesTitle} ({status.doc_changes.length})
              </div>

              {status.doc_changes.length === 0 ? (
                <div
                  className="py-5 text-center text-xs text-[var(--text-muted)] rounded-xl border border-dashed"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {t.gitModal.noDocChanges}
                </div>
              ) : (
                <div className="max-h-44 overflow-y-auto scroller space-y-1">
                  {status.doc_changes.map((ch) => (
                    <label
                      key={ch.path}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border cursor-pointer bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={selected.has(ch.path)}
                          onChange={() => toggleFile(ch.path)}
                          className="w-4 h-4"
                        />
                        <span className="text-xs font-mono truncate">{ch.path}</span>
                      </div>
                      <span className="text-[10px] uppercase text-[var(--text-muted)]">
                        {ch.status}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {status.doc_changes.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  {t.gitModal.commitMessage}
                </label>
                <input
                  type="text"
                  disabled={busy}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleCommit(hasRemote);
                    }
                  }}
                  placeholder={t.gitModal.commitPlaceholder}
                  className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)] disabled:opacity-50"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>
            )}

            <div
              className="flex items-center justify-between gap-2 pt-3 border-t"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                {hasRemote && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handlePull}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] disabled:opacity-45 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {action === 'pulling' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                    ) : (
                      <ArrowDown className="w-3.5 h-3.5" />
                    )}
                    {t.gitModal.pull}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {status.doc_changes.length > 0 ? (
                  <button
                    type="button"
                    disabled={busy || selected.size === 0 || !message.trim()}
                    onClick={() => void handleCommit(hasRemote)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    {action === 'committing' || action === 'pushing' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : hasRemote ? (
                      <ArrowUp className="w-4 h-4" />
                    ) : (
                      <GitCommit className="w-4 h-4" />
                    )}
                    {hasRemote ? t.gitModal.commitAndPush : t.gitModal.commitOnly}
                  </button>
                ) : hasRemote && totalAhead > 0 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handlePushOnly}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    {action === 'pushing' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ArrowUp className="w-4 h-4" />
                    )}
                    {t.gitModal.push} ({totalAhead})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl text-sm bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    {t.common.close}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
