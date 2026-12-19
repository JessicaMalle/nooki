import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  GitBranch,
  GitCommit,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type { GitConflictFile, GitDocStatus } from '@/types';

type ActiveAction = 'idle' | 'committing' | 'pushing' | 'pulling' | 'refreshing';

interface CommitSyncModalProps {
  open: boolean;
  repoId: string;
  onClose: () => void;
  onSynced: (toastMessage?: string) => void;
  onOpenConflicts: (conflicts: GitConflictFile[]) => void;
}

export function CommitSyncModal({
  open,
  repoId,
  onClose,
  onSynced,
  onOpenConflicts,
}: CommitSyncModalProps) {
  const { t } = useI18n();
  const [status, setStatus] = useState<GitDocStatus | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('docs: ');
  const [remoteTarget, setRemoteTarget] = useState('__all__');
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
      setMessage('docs: ');
      setRemoteTarget('__all__');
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
        const res = await api.gitPushRepo(repoId, remoteTarget);
        if (!res.success) {
          throw new Error(`Commit créé, mais ${res.message}`);
        }
        msg = t.gitModal.committedAndPushed(count, res.message);
      }
      setFeedback(msg);
      setMessage('docs: ');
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
      const targets = remoteTarget === '__all__'
        ? status?.remotes.map((remote) => remote.name) ?? []
        : [remoteTarget];
      let message = '';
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
        message = res.message;
      }
      if (completed === 0) {
        setError('Aucun remote Git configuré');
        return;
      }
      setFeedback(message);
      await loadStatus(true);
      notified = true;
      onSynced(`Pull : ${message}`);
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
      const res = await api.gitPushRepo(repoId, remoteTarget);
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

  const handleRefresh = async () => {
    if (!beginAction('refreshing')) return;
    try {
      await loadStatus(true);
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

  return (
    <Modal open={open} onClose={onClose} title={t.gitModal.title} maxWidthClass="w-[640px]">
      <div className="p-6 space-y-4 overflow-y-auto scroller">
        {loading || (!status && !error) ? (
          <div className="py-10 flex items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
            {t.common.loading}
          </div>
        ) : !status ? (
          <div className="py-8 text-center space-y-3" role="alert">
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
          <div className="py-8 text-center text-sm text-[var(--text-secondary)]">
            {t.gitModal.noGit}
          </div>
        ) : (
          <>
            {/* Branch & Remote Sync Bar */}
            <div
              className="p-3.5 rounded-xl border bg-[var(--bg-elevated)] space-y-2.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm">
                  <GitBranch className="w-4 h-4 text-[var(--accent)]" />
                  <span className="text-xs text-[var(--text-muted)]">{t.gitModal.branch}:</span>
                  <span className="font-mono font-semibold">{status.branch ?? 'HEAD'}</span>
                </div>

                <div className="flex items-center gap-2">
                  {status.remotes.length > 0 && (
                    <select
                      disabled={busy}
                      value={remoteTarget}
                      onChange={(e) => setRemoteTarget(e.target.value)}
                      className="text-xs px-2.5 py-1.5 rounded-lg border bg-[var(--bg-surface)] disabled:opacity-50"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <option value="__all__">{t.gitModal.pushAll}</option>
                      {status.remotes.map((r) => (
                        <option key={r.name} value={r.name}>
                          {r.name} (↑{r.ahead} ↓{r.behind})
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    disabled={busy || status.remotes.length === 0}
                    onClick={handlePull}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {action === 'pulling' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                    ) : (
                      <ArrowDown className="w-3.5 h-3.5" />
                    )}
                    {t.gitModal.pull}
                  </button>

                  <button
                    type="button"
                    disabled={busy || status.remotes.length === 0}
                    onClick={handlePushOnly}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {action === 'pushing' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                    ) : (
                      <ArrowUp className="w-3.5 h-3.5" />
                    )}
                    {t.gitModal.push}
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRefresh()}
                    aria-label={t.common.refresh}
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer disabled:opacity-45"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${action === 'refreshing' ? 'animate-spin' : ''}`}
                    />
                  </button>
                </div>
              </div>

              {/* Remote badges */}
              {status.remotes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  {status.remotes.map((r) => (
                    <span
                      key={r.name}
                      title={r.url}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-mono bg-[var(--bg-surface)] border text-[var(--text-secondary)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <span className="font-semibold text-[var(--text-primary)]">{r.name}</span>
                      <span
                        style={{
                          color: r.ahead > 0 ? 'var(--accent)' : 'var(--text-muted)',
                        }}
                      >
                        ↑{r.ahead}
                      </span>
                      <span
                        style={{
                          color: r.behind > 0 ? 'var(--status-warning)' : 'var(--text-muted)',
                        }}
                      >
                        ↓{r.behind}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Live progress banner */}
            {actionLabel && (
              <div
                className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border bg-[var(--accent-soft)] text-xs font-medium text-[var(--accent)]"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>{actionLabel}</span>
              </div>
            )}

            {/* Success banner */}
            {feedback && !actionLabel && (
              <div
                className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs font-medium"
                style={{
                  borderColor: 'var(--status-success)',
                  backgroundColor: 'rgba(21, 128, 61, 0.1)',
                  color: 'var(--status-success)',
                }}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{feedback}</span>
              </div>
            )}

            {/* Error banner */}
            {error && !actionLabel && (
              <div
                className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs"
                style={{
                  borderColor: 'var(--status-danger)',
                  backgroundColor: 'rgba(185, 28, 28, 0.08)',
                  color: 'var(--status-danger)',
                }}
              >
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words">{error}</span>
              </div>
            )}

            {/* Conflicts Banner */}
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

            {/* Code isolation reassurance */}
            {status.code_dirty_count > 0 && (
              <div
                className="flex items-center gap-2 px-3 py-2 rounded-xl border text-xs bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <ShieldCheck className="w-4 h-4 text-[var(--status-success)] shrink-0" />
                {t.gitModal.codeDirtyNotice(status.code_dirty_count)}
              </div>
            )}

            {/* Doc changes list */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {t.gitModal.docChangesTitle} ({status.doc_changes.length})
                </span>
                {status.doc_changes.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelected(
                        new Set(
                          status.doc_changes
                            .filter((c) => c.status !== 'conflict')
                            .map((c) => c.path)
                        )
                      )
                    }
                    className="text-xs text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    {t.gitModal.selectAll}
                  </button>
                )}
              </div>

              {status.doc_changes.length === 0 ? (
                <div
                  className="py-6 text-center text-xs text-[var(--text-muted)] rounded-xl border border-dashed"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {t.gitModal.noDocChanges}
                </div>
              ) : (
                <div className="max-h-48 overflow-y-auto scroller space-y-1 pr-1">
                  {status.doc_changes.map((ch) => (
                    <label
                      key={ch.path}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border cursor-pointer bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)]"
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
                      <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--accent)]">
                        {ch.status}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Commit message */}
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
                      void handleCommit(false);
                    }
                  }}
                  placeholder={t.gitModal.commitPlaceholder}
                  className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)] disabled:opacity-50"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>
            )}

            <div
              className="flex justify-end gap-2 pt-3 border-t"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-sm bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
              >
                {t.common.close}
              </button>
              {status.doc_changes.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={busy || selected.size === 0 || !message.trim()}
                    onClick={() => void handleCommit(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {action === 'committing' ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                    ) : (
                      <GitCommit className="w-4 h-4" />
                    )}
                    {t.gitModal.commitOnly}
                  </button>
                  {status.remotes.length > 0 && (
                    <button
                      type="button"
                      disabled={busy || selected.size === 0 || !message.trim()}
                      onClick={() => void handleCommit(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      {action === 'committing' || action === 'pushing' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ArrowUp className="w-4 h-4" />
                      )}
                      {t.gitModal.commitAndPush}
                    </button>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
