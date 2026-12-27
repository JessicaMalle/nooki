import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  Check,
  CheckCircle2,
  CloudDownload,
  FileDiff,
  FileMinus2,
  FilePlus2,
  FileQuestion,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  History,
  Loader2,
  PenLine,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { DiffViewer } from '@/components/git/DiffViewer';
import { RemotesModal } from '@/components/git/RemotesModal';
import { Modal } from '@/components/ui/Modal';
import { useModules } from '@/context/ModulesContext';
import { api } from '@/lib/tauri';
import type {
  AiCommitPlanResponse,
  ChangedFile,
  CommitInfo,
  DocHealthReport,
  MultiPushResult,
  NookiConfig,
  PlannedCommit,
  ProjectOpState,
  RepoStatus,
  SpaceEntry,
} from '@/types';

interface GitWorkspaceProps {
  space: SpaceEntry;
  config: NookiConfig;
  opState: ProjectOpState;
  refreshSignal: number;
  onPatchOp: (spaceId: string, patch: Partial<ProjectOpState>) => void;
  onOpenDocsDriftSync: (relPaths: string[]) => void;
  onConfigChanged: () => void;
  onToast: (msg: string) => void;
}

export function GitWorkspace({
  space,
  config,
  opState,
  refreshSignal,
  onPatchOp,
  onOpenDocsDriftSync,
  onConfigChanged,
  onToast,
}: GitWorkspaceProps) {
  const modules = useModules();
  const [status, setStatus] = useState<RepoStatus | null>(null);
  const [history, setHistory] = useState<CommitInfo[]>([]);
  const [docHealth, setDocHealth] = useState<DocHealthReport | null>(null);
  const [tab, setTab] = useState<'changes' | 'history'>('changes');

  const [selectedFile, setSelectedFile] = useState<ChangedFile | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<CommitInfo | null>(null);
  const [diffText, setDiffText] = useState('');
  const [diffLoading, setDiffLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [manualOpen, setManualOpen] = useState(false);
  const [manualMsg, setManualMsg] = useState('');
  const [manualFiles, setManualFiles] = useState<Set<string>>(new Set());
  const [remotesOpen, setRemotesOpen] = useState(false);
  const [previewPlan, setPreviewPlan] = useState<AiCommitPlanResponse | null>(null);
  const [pushResult, setPushResult] = useState<MultiPushResult | null>(null);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [st, hist] = await Promise.all([
        api.getGitRepoStatus(space.id),
        api.getGitCommitHistory(space.id, 40),
      ]);
      setStatus(st);
      setHistory(hist);
      setManualFiles(new Set(st.files.map((f) => f.path)));
      if (modules.docs) {
        api
          .computeDocHealth(space.id)
          .then((h) => setDocHealth(h))
          .catch(() => setDocHealth(null));
      }
      if (st.files.length > 0) {
        setSelectedFile((prev) =>
          prev && st.files.some((f) => f.path === prev.path) ? prev : st.files[0]
        );
      } else {
        setSelectedFile(null);
      }
    } catch (e) {
      onToast(String(e));
    } finally {
      setRefreshing(false);
    }
  }, [space.id, modules.docs, onToast]);

  useEffect(() => {
    setSelectedFile(null);
    setSelectedCommit(null);
    setDiffText('');
    setPushResult(null);
    setManualOpen(false);
    void refreshAll();
  }, [space.id, refreshSignal, refreshAll]);

  useEffect(() => {
    let cancelled = false;
    if (tab === 'changes' && selectedFile) {
      setDiffLoading(true);
      api
        .getGitFileDiff(selectedFile.path, selectedFile.status, space.id)
        .then((txt) => {
          if (!cancelled) setDiffText(txt);
        })
        .catch((e) => {
          if (!cancelled) setDiffText(String(e));
        })
        .finally(() => {
          if (!cancelled) setDiffLoading(false);
        });
    } else if (tab === 'history' && selectedCommit) {
      setDiffLoading(true);
      api
        .getGitCommitDiff(selectedCommit.hash, space.id)
        .then((txt) => {
          if (!cancelled) setDiffText(txt);
        })
        .catch((e) => {
          if (!cancelled) setDiffText(String(e));
        })
        .finally(() => {
          if (!cancelled) setDiffLoading(false);
        });
    } else {
      setDiffText('');
    }
    return () => {
      cancelled = true;
    };
  }, [tab, selectedFile, selectedCommit, space.id]);

  const driftedPages = useMemo(
    () => (docHealth?.pages ?? []).filter((p) => p.severity === 'moderate' || p.severity === 'critical'),
    [docHealth]
  );

  const filesCount = status?.files.length ?? 0;
  const remotes = status?.remotes ?? [];
  const pushTarget =
    space.push_target === '__all__' || remotes.some((r) => r.name === space.push_target)
      ? space.push_target
      : '__all__';
  const targetRemotes =
    pushTarget === '__all__' ? remotes : remotes.filter((r) => r.name === pushTarget);
  const aheadCount = targetRemotes.length > 0 ? Math.max(...targetRemotes.map((r) => r.ahead)) : 0;

  const handleAiCommit = async () => {
    onPatchOp(space.id, { committing: true, badge: undefined });
    try {
      if (config.ai.preview_before_commit) {
        const plan = await api.planAiCommits(space.id);
        setPreviewPlan(plan);
      } else {
        const res = await api.aiCommitNow(space.id);
        onPatchOp(space.id, { badge: 'done' });
        onToast(`${res.commits.length} commit(s) IA créé(s) (${res.model_used})`);
        await refreshAll();
      }
    } catch (e) {
      onPatchOp(space.id, { badge: 'error' });
      onToast(String(e));
    } finally {
      onPatchOp(space.id, { committing: false });
    }
  };

  const executePlanned = async (commits: PlannedCommit[]) => {
    onPatchOp(space.id, { committing: true });
    try {
      const done = await api.executeGitCommitPlan(commits, space.id);
      setPreviewPlan(null);
      onPatchOp(space.id, { badge: 'done' });
      onToast(`${done.length} commit(s) exécuté(s)`);
      await refreshAll();
    } catch (e) {
      onPatchOp(space.id, { badge: 'error' });
      onToast(String(e));
    } finally {
      onPatchOp(space.id, { committing: false });
    }
  };

  const handleManualCommit = async () => {
    const files = Array.from(manualFiles);
    if (!manualMsg.trim() || files.length === 0) return;
    await executePlanned([{ message: manualMsg.trim(), files }]);
    setManualMsg('');
    setManualOpen(false);
  };

  const handlePush = async () => {
    onPatchOp(space.id, { pushing: true, badge: undefined });
    try {
      const res = await api.gitPushProject(pushTarget, false, space.id);
      setPushResult(res);
      const allOk = res.results.every((r) => r.ok);
      onPatchOp(space.id, { badge: allOk ? 'done' : 'error' });
      onToast(
        allOk
          ? `Push réussi sur ${res.results.length} remote(s)`
          : `Push partiel : vérifie le détail`
      );
      await refreshAll();
    } catch (e) {
      onPatchOp(space.id, { badge: 'error' });
      onToast(String(e));
    } finally {
      onPatchOp(space.id, { pushing: false });
    }
  };

  const handleFetch = async () => {
    onPatchOp(space.id, { fetching: true });
    try {
      const msg = await api.gitFetchAll(space.id);
      onToast(msg);
      await refreshAll();
    } catch (e) {
      onToast(String(e));
    } finally {
      onPatchOp(space.id, { fetching: false });
    }
  };

  const handlePull = async () => {
    onPatchOp(space.id, { pulling: true });
    try {
      const msg = await api.gitPullProject(pushTarget === '__all__' ? null : pushTarget, space.id);
      onToast(msg);
      await refreshAll();
    } catch (e) {
      onToast(String(e));
    } finally {
      onPatchOp(space.id, { pulling: false });
    }
  };

  const openCommitFromOverview = (commit: CommitInfo) => {
    setTab('history');
    setSelectedCommit(commit);
  };

  const emptyOverview = (
    <div className="flex-1 flex items-center justify-center p-8">
      <div className="w-full max-w-xl flex flex-col gap-5">
        {/* Clean Status Card */}
        <div
          className="rounded-2xl border p-5 flex items-center justify-between gap-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
              style={{
                backgroundColor:
                  aheadCount > 0 ? 'var(--accent-soft)' : 'rgba(21, 128, 61, 0.12)',
                color: aheadCount > 0 ? 'var(--accent)' : 'var(--status-success)',
              }}
            >
              {aheadCount > 0 ? (
                <ArrowUpFromLine className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold">
                {filesCount === 0
                  ? aheadCount > 0
                    ? `${aheadCount} commit${aheadCount > 1 ? 's' : ''} prêt${aheadCount > 1 ? 's' : ''} à pousser`
                    : 'Arbre de travail propre et synchronisé'
                  : `${filesCount} fichier(s) modifié(s)`}
              </div>
              <div className="text-xs text-[var(--text-muted)] mt-0.5">
                Branche <code className="font-mono text-[var(--accent)]">{status?.branch ?? 'main'}</code>
                {remotes.length > 0 && ` · ${remotes.length} remote${remotes.length > 1 ? 's' : ''}`}
              </div>
            </div>
          </div>

          {aheadCount > 0 && remotes.length > 0 && (
            <button
              type="button"
              disabled={opState.pushing}
              onClick={() => void handlePush()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white shrink-0 shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {opState.pushing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ArrowUpFromLine className="w-3.5 h-3.5" />
              )}
              Push ({aheadCount})
            </button>
          )}
        </div>

        {/* Remotes Overview */}
        {remotes.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Remotes configurés
              </span>
              <button
                type="button"
                onClick={() => setRemotesOpen(true)}
                className="text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
              >
                Gérer
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {remotes.map((r) => (
                <div
                  key={r.name}
                  className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                      <span>{r.name}</span>
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--text-muted)] truncate mt-0.5">
                      {r.url}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] font-mono shrink-0">
                    {r.ahead > 0 && (
                      <span
                        className="px-1.5 py-0.5 rounded-md font-semibold"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent)',
                        }}
                      >
                        ↑{r.ahead}
                      </span>
                    )}
                    {r.behind > 0 && (
                      <span
                        className="px-1.5 py-0.5 rounded-md font-semibold"
                        style={{
                          backgroundColor: 'rgba(217, 119, 6, 0.12)',
                          color: 'var(--status-warning)',
                        }}
                      >
                        ↓{r.behind}
                      </span>
                    )}
                    {r.ahead === 0 && r.behind === 0 && (
                      <Check className="w-3.5 h-3.5 text-[var(--status-success)]" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Recent Commits Quick Inspect */}
        {history.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Derniers commits (cliquer pour inspecter le diff)
              </span>
            </div>
            <div
              className="rounded-2xl border divide-y overflow-hidden"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {history.slice(0, 6).map((c) => (
                <button
                  key={c.hash}
                  type="button"
                  onClick={() => openCommitFromOverview(c)}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <GitCommitHorizontal className="w-4 h-4 text-[var(--accent)] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate">{c.message}</div>
                      <div className="text-[10.5px] font-mono text-[var(--text-muted)]">
                        {c.short_hash} · {c.author}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!c.is_pushed && (
                      <span
                        className="px-1.5 py-0.5 rounded-full text-[10px] font-medium"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent)',
                        }}
                      >
                        local
                      </span>
                    )}
                    <span className="text-[10.5px] font-mono text-[var(--text-muted)]">
                      {c.date_relative}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* Left Git Operations Sidebar */}
      <aside
        className="w-[320px] shrink-0 h-full border-r flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        {/* Slim h-11 (44px) Branch & Sync Toolbar — aligned horizontally with DiffViewer */}
        <div
          className="h-11 px-3 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold truncate"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <GitBranch className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{status?.branch ?? 'main'}</span>
            </span>

            <button
              type="button"
              onClick={() => setRemotesOpen(true)}
              title="Configurer les remotes GitNook / GitHub"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shrink-0"
            >
              <Globe className="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
              <span>{remotes.length}</span>
            </button>
          </div>

          <div role="toolbar" aria-label="Actions synchronisation Git" className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleFetch()}
              disabled={opState.fetching}
              title="Fetch tous les remotes"
              aria-label="Fetch"
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-45"
            >
              {opState.fetching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudDownload className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void handlePull()}
              disabled={opState.pulling}
              title="Pull"
              aria-label="Pull"
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-45"
            >
              {opState.pulling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ArrowDownToLine className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={refreshing}
              title="Actualiser"
              aria-label="Actualiser le statut Git"
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {/* Contextual Action Area — shows only relevant actions, zero disabled clutter */}
        <div
          className="p-3 border-b flex flex-col gap-2.5 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {filesCount > 0 ? (
            <>
              <div className="grid grid-cols-[1fr_auto] gap-1.5">
                <button
                  type="button"
                  disabled={opState.committing}
                  onClick={() => void handleAiCommit()}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl text-xs font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer"
                  style={{ background: 'var(--brand-gradient)' }}
                >
                  {opState.committing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  Commit IA ({filesCount})
                </button>
                <button
                  type="button"
                  onClick={() => setManualOpen((v) => !v)}
                  title="Rédiger un commit manuel"
                  aria-pressed={manualOpen}
                  className={`h-9 px-2.5 rounded-xl border inline-flex items-center gap-1 text-xs font-medium transition-colors cursor-pointer ${
                    manualOpen
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                  style={{ borderColor: manualOpen ? 'var(--accent)' : 'var(--border-subtle)' }}
                >
                  <PenLine className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              {manualOpen && (
                <div
                  className="rounded-xl border p-2.5 flex flex-col gap-2"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <textarea
                    rows={2}
                    value={manualMsg}
                    onChange={(e) => setManualMsg(e.target.value)}
                    placeholder="feat: message du commit…"
                    className="w-full px-2.5 py-1.5 rounded-lg border text-xs bg-[var(--bg-surface)] resize-y outline-none"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button
                    type="button"
                    disabled={!manualMsg.trim() || manualFiles.size === 0 || opState.committing}
                    onClick={() => void handleManualCommit()}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
                    style={{ backgroundColor: 'var(--accent-strong)' }}
                  >
                    Committer {manualFiles.size} fichier(s)
                  </button>
                </div>
              )}
            </>
          ) : null}

          {/* Push bar when ahead > 0, or calm synced bar when everything is clean */}
          {remotes.length > 0 && aheadCount > 0 ? (
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                disabled={opState.pushing}
                onClick={() => void handlePush()}
                className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl text-xs font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {opState.pushing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowUpFromLine className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Push {aheadCount} commit{aheadCount > 1 ? 's' : ''}
              </button>

              {remotes.length > 1 && (
                <select
                  aria-label="Cible Push"
                  value={pushTarget}
                  onChange={async (e) => {
                    await api.setSpacePushTarget(space.id, e.target.value);
                    onConfigChanged();
                  }}
                  className="w-full h-8 px-2.5 rounded-lg border text-[11px] bg-[var(--bg-canvas)] text-[var(--text-secondary)] outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <option value="__all__">Tout pousser ({remotes.length} remotes)</option>
                  {remotes.map((r) => (
                    <option key={r.name} value={r.name}>
                      {r.name} uniquement {r.ahead > 0 ? `(↑${r.ahead})` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
          ) : filesCount === 0 ? (
            <div
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs"
              style={{ backgroundColor: 'var(--bg-elevated)' }}
            >
              <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] font-medium">
                <Check className="w-3.5 h-3.5 text-[var(--status-success)]" aria-hidden="true" />
                {remotes.length === 0 ? 'Dépôt local propre' : 'À jour avec les remotes'}
              </span>
              {remotes.length === 0 && (
                <button
                  type="button"
                  onClick={() => setRemotesOpen(true)}
                  className="text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Lier
                </button>
              )}
            </div>
          ) : null}

          {/* Live Zero-LLM Doc Drift Banner */}
          {modules.docs && driftedPages.length > 0 && (
            <div
              className="rounded-xl border p-2.5 flex flex-col gap-1.5"
              style={{
                backgroundColor: 'rgba(217, 119, 6, 0.08)',
                borderColor: 'rgba(217, 119, 6, 0.28)',
              }}
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--status-warning)]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{driftedPages.length} page(s) doc en drift</span>
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] truncate">
                {driftedPages
                  .slice(0, 3)
                  .map((p) => p.rel_path)
                  .join(', ')}
              </div>
              <button
                type="button"
                onClick={() => onOpenDocsDriftSync(driftedPages.map((p) => p.rel_path))}
                className="self-start inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'rgba(217, 119, 6, 0.35)', color: 'var(--text-primary)' }}
              >
                <BookOpen className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                Synchroniser la doc
              </button>
            </div>
          )}

          {/* Inline Push Feedback */}
          {pushResult && (
            <div
              className="rounded-xl border p-2.5 text-[11px] flex flex-col gap-1"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              {pushResult.results.map((r) => (
                <div key={r.remote} className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1">
                    <CheckCircle2
                      className="w-3 h-3"
                      style={{
                        color: r.ok ? 'var(--status-success)' : 'var(--status-danger)',
                      }}
                    />
                    {r.remote}
                  </span>
                  <span className="text-[var(--text-muted)] truncate">{r.summary}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Accessible Tabs (zero layout shift underline via aria-selected) */}
        <div
          role="tablist"
          aria-label="Affichage Git"
          className="grid grid-cols-2 border-b text-xs shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'changes'}
            onClick={() => setTab('changes')}
            className="nooki-tab h-9 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            Changements ({filesCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            onClick={() => {
              setTab('history');
              if (!selectedCommit && history.length > 0) {
                setSelectedCommit(history[0]);
              }
            }}
            className="nooki-tab h-9 font-medium inline-flex items-center justify-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            Historique ({history.length})
          </button>
        </div>

        {/* File / Commit List */}
        <div className="flex-1 overflow-y-auto scroller p-2 flex flex-col gap-0.5">
          {tab === 'changes' ? (
            filesCount === 0 ? (
              <div className="px-4 py-10 text-center flex flex-col items-center gap-2 text-xs text-[var(--text-muted)]">
                <CheckCircle2 className="w-6 h-6 opacity-50 text-[var(--status-success)]" />
                <span>Aucune modification en attente</span>
              </div>
            ) : (
              status?.files.map((f) => {
                const active = selectedFile?.path === f.path;
                const Icon =
                  f.status === 'A'
                    ? FilePlus2
                    : f.status === 'D'
                      ? FileMinus2
                      : f.status === '??'
                        ? FileQuestion
                        : FileDiff;
                return (
                  <div
                    key={f.path}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs transition-colors ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                        : 'hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {manualOpen && (
                      <input
                        type="checkbox"
                        checked={manualFiles.has(f.path)}
                        onChange={(e) => {
                          setManualFiles((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(f.path);
                            else next.delete(f.path);
                            return next;
                          });
                        }}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedFile(f)}
                      className="flex-1 flex items-center justify-between gap-2 min-w-0 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Icon className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                        <span className="truncate font-mono text-[11px]">{f.path}</span>
                      </span>
                      <span className="text-[10px] font-mono shrink-0 flex gap-1">
                        {f.additions > 0 && (
                          <span style={{ color: 'var(--diff-add-text)' }}>+{f.additions}</span>
                        )}
                        {f.deletions > 0 && (
                          <span style={{ color: 'var(--diff-del-text)' }}>-{f.deletions}</span>
                        )}
                      </span>
                    </button>
                  </div>
                );
              })
            )
          ) : (
            history.map((c) => {
              const active = selectedCommit?.hash === c.hash;
              return (
                <button
                  key={c.hash}
                  type="button"
                  onClick={() => setSelectedCommit(c)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{c.message}</span>
                    {!c.is_pushed && (
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        title="Non poussé"
                        style={{ backgroundColor: 'var(--accent)' }}
                      />
                    )}
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] mt-0.5 font-mono">
                    <span>
                      {c.short_hash} · {c.author}
                    </span>
                    <span>{c.date_relative}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Diff Viewer or Rich Repository Overview */}
      <DiffViewer
        title={
          tab === 'changes'
            ? (selectedFile?.path ?? '')
            : (selectedCommit?.message ?? '')
        }
        subtitle={
          tab === 'changes'
            ? selectedFile
              ? `${selectedFile.status}${selectedFile.additions || selectedFile.deletions ? ` · +${selectedFile.additions} -${selectedFile.deletions}` : ''}`
              : undefined
            : selectedCommit?.short_hash
        }
        diffText={diffText}
        loading={diffLoading}
        emptyContent={emptyOverview}
      />

      <RemotesModal
        open={remotesOpen}
        spaceId={space.id}
        repoName={space.name}
        remotes={remotes}
        hasGitNookConfigured={Boolean(config.gitnook.url.trim() && config.gitnook.token.trim())}
        onClose={() => setRemotesOpen(false)}
        onChanged={() => void refreshAll()}
      />

      {/* AI Commit Preview Modal (with Drift alert!) */}
      <Modal
        open={Boolean(previewPlan)}
        onClose={() => setPreviewPlan(null)}
        title={`Aperçu du plan Commit IA (${previewPlan?.model_used ?? ''})`}
        maxWidth="max-w-xl"
      >
        {previewPlan && (
          <div className="p-5 flex flex-col gap-4 text-sm">
            {previewPlan.impacted_doc_pages.length > 0 && (
              <div
                className="rounded-xl border p-3 text-xs flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'rgba(217, 119, 6, 0.08)',
                  borderColor: 'rgba(217, 119, 6, 0.32)',
                }}
              >
                <span>
                  ⚠️ {previewPlan.impacted_doc_pages.length} page(s) de doc impactée(s) détectée(s).
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const paths = previewPlan.impacted_doc_pages.map((p) => p.rel_path);
                    setPreviewPlan(null);
                    onOpenDocsDriftSync(paths);
                  }}
                  className="px-2.5 py-1 rounded-lg font-medium border cursor-pointer"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  Sync Docs d'abord
                </button>
              </div>
            )}
            <div className="flex flex-col gap-2 max-h-72 overflow-y-auto scroller">
              {previewPlan.commits.map((c, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border p-3"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="font-mono text-xs font-semibold">{c.message}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {c.files.map((fp) => (
                      <span
                        key={fp}
                        className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-[10px] font-mono text-[var(--text-secondary)]"
                      >
                        {fp}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreviewPlan(null)}
                className="px-4 py-2 rounded-xl border text-xs cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={opState.committing}
                onClick={() => void executePlanned(previewPlan.commits)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                Exécuter {previewPlan.commits.length} commit(s)
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
