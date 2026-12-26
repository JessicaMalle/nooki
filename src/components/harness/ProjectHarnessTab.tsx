import { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  FileCode2,
  GitCommit,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { MarkdownReader } from '@/components/editor/MarkdownReader';
import { SensorBadgeBar } from '@/components/harness/SensorBadgeBar';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type {
  ApplyProposalItem,
  ApplyProposalsResult,
  BlueprintPageSpec,
  BootstrapPlan,
  DocHealthReport,
  PageProposal,
  RunKind,
  RunStatus,
  TaskState,
} from '@/types';

export interface MultiTaskItem {
  taskId: string;
  label: string;
  relPath: string | null;
  sectionDir: string | null;
  state: TaskState;
  proposal: PageProposal | null;
  error: string | null;
}

interface ProjectHarnessTabProps {
  repoId: string;
  repoPath: string;
  docHealth: DocHealthReport | null;
  running: boolean;
  activeRunId: string | null;
  runKind: RunKind | null;
  runStatus: RunStatus | null;
  tasks: MultiTaskItem[];
  totalTasks: number;
  error: string | null;
  onStartBootstrap: (pages: BlueprintPageSpec[], autoApply: boolean) => Promise<void>;
  onStartDriftSync: (relPaths: string[], autoApply: boolean) => Promise<void>;
  onRetryFailed: (failedRunId: string, autoApply: boolean) => Promise<void>;
  onAppliedProposals: (result: ApplyProposalsResult, openCommitModal: boolean) => void;
}

export function ProjectHarnessTab({
  repoId,
  repoPath,
  docHealth,
  running,
  activeRunId,
  runKind,
  runStatus,
  tasks,
  totalTasks,
  error,
  onStartBootstrap,
  onStartDriftSync,
  onRetryFailed,
  onAppliedProposals,
}: ProjectHarnessTabProps) {
  const { t } = useI18n();
  const autoApplyId = useId();

  const [plan, setPlan] = useState<BootstrapPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [autoApplyAutoPages, setAutoApplyAutoPages] = useState(false);

  const [selectedDriftPaths, setSelectedDriftPaths] = useState<Set<string>>(new Set());
  const [approvedTaskIds, setApprovedTaskIds] = useState<Set<string>>(new Set());
  const [inspectedTaskId, setInspectedTaskId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'preview' | 'source'>('preview');
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  const driftedPages = useMemo(
    () => (docHealth?.pages ?? []).filter((p) => p.severity !== 'none'),
    [docHealth]
  );

  // Pre-select moderate/critical drifted pages whenever docHealth refreshes
  useEffect(() => {
    setSelectedDriftPaths(
      new Set(
        driftedPages
          .filter((p) => p.severity === 'moderate' || p.severity === 'critical')
          .map((p) => p.rel_path)
      )
    );
  }, [driftedPages]);

  // Reset blueprint plan when switching repo
  useEffect(() => {
    setPlan(null);
    setPlanError(null);
    setApplyError(null);
  }, [repoId]);

  // Auto-approve newly ready proposals and focus the first completed task
  useEffect(() => {
    const readyIds = tasks
      .filter((task) => task.state === 'ready_for_review' && task.proposal)
      .map((task) => task.taskId);

    setApprovedTaskIds((prev) => {
      const next = new Set(prev);
      for (const id of readyIds) {
        if (!prev.has(id)) next.add(id);
      }
      for (const existing of prev) {
        if (!tasks.some((task) => task.taskId === existing)) {
          next.delete(existing);
        }
      }
      return next;
    });

    if (
      tasks.length > 0 &&
      (!inspectedTaskId || !tasks.some((task) => task.taskId === inspectedTaskId))
    ) {
      const firstReady = tasks.find((task) => task.proposal);
      setInspectedTaskId(firstReady?.taskId ?? tasks[0].taskId);
    }
  }, [tasks, inspectedTaskId]);

  const handleProposeBlueprint = async () => {
    if (planning || running) return;
    setPlanning(true);
    setPlanError(null);
    try {
      const generated = await api.proposeBootstrapPlan(repoId);
      setPlan(generated);
    } catch (e) {
      setPlanError(String(e));
    } finally {
      setPlanning(false);
    }
  };

  const toggleBlueprintPage = (id: string) => {
    setPlan((prev) =>
      prev
        ? {
            ...prev,
            pages: prev.pages.map((p) => (p.id === id ? { ...p, selected: !p.selected } : p)),
          }
        : prev
    );
  };

  const updateBlueprintTitle = (id: string, title: string) => {
    setPlan((prev) =>
      prev
        ? {
            ...prev,
            pages: prev.pages.map((p) => (p.id === id ? { ...p, title } : p)),
          }
        : prev
    );
  };

  const toggleBlueprintMermaid = (id: string) => {
    setPlan((prev) =>
      prev
        ? {
            ...prev,
            pages: prev.pages.map((p) =>
              p.id === id ? { ...p, include_mermaid: !p.include_mermaid } : p
            ),
          }
        : prev
    );
  };

  const toggleDriftPath = (relPath: string) => {
    setSelectedDriftPaths((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) next.delete(relPath);
      else next.add(relPath);
      return next;
    });
  };

  const toggleApprovedTask = (taskId: string) => {
    setApprovedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const selectedBlueprintCount = plan?.pages.filter((p) => p.selected).length ?? 0;

  const readyTasks = useMemo(
    () => tasks.filter((task) => task.state === 'ready_for_review' && task.proposal),
    [tasks]
  );
  const failedTasks = useMemo(
    () => tasks.filter((task) => task.state === 'failed' || task.state === 'cancelled'),
    [tasks]
  );
  const completedCount = useMemo(
    () =>
      tasks.filter(
        (task) =>
          task.state === 'ready_for_review' ||
          task.state === 'applied' ||
          task.state === 'failed' ||
          task.state === 'cancelled'
      ).length,
    [tasks]
  );

  const approvedItems = useMemo(
    () => readyTasks.filter((task) => approvedTaskIds.has(task.taskId)),
    [readyTasks, approvedTaskIds]
  );

  const inspectedTask = useMemo(
    () => tasks.find((task) => task.taskId === inspectedTaskId) ?? readyTasks[0] ?? tasks[0] ?? null,
    [tasks, inspectedTaskId, readyTasks]
  );

  const handleApplyBatch = async (openCommitModal: boolean) => {
    if (applying || approvedItems.length === 0) return;
    setApplying(true);
    setApplyError(null);
    try {
      const items: ApplyProposalItem[] = approvedItems.map((task) => {
        const proposal = task.proposal!;
        return {
          rel_path: proposal.rel_path ?? task.relPath,
          section_dir: proposal.section_dir ?? task.sectionDir,
          title: proposal.result.title || task.label || 'Documentation',
          icon: proposal.result.icon || '📄',
          tags: proposal.result.tags ?? [],
          markdown_body: proposal.result.markdown_body,
          provenance: proposal.provenance ?? null,
        };
      });
      const kindLabel = runKind === 'drift_sync' ? 'sync documentation drift' : 'bootstrap documentation';
      const result = await api.applyHarnessProposals({
        repoId,
        items,
        kindLabel,
      });
      onAppliedProposals(result, openCommitModal);
    } catch (e) {
      setApplyError(String(e));
    } finally {
      setApplying(false);
    }
  };

  const stateLabel = (state: TaskState): string => {
    switch (state) {
      case 'queued':
        return t.aiModal.taskQueued;
      case 'running':
        return t.aiModal.taskRunning;
      case 'verifying':
        return t.aiModal.taskVerifying;
      case 'repairing':
        return t.aiModal.taskRepairing;
      case 'ready_for_review':
        return t.aiModal.taskReady;
      case 'applied':
        return t.aiModal.taskAutoApplied;
      case 'failed':
      case 'cancelled':
        return t.aiModal.taskFailed;
    }
  };

  return (
    <div className="space-y-4">
      {/* Compact Doc Health Overview */}
      {docHealth && (
        <section
          className="rounded-xl border p-3 bg-[var(--bg-canvas)] space-y-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent)]" />
              {t.aiModal.healthScoreLabel}
            </span>
            <span
              className="font-mono text-xs font-semibold px-2 py-0.5 rounded-full"
              style={{
                backgroundColor:
                  docHealth.overall_score >= 80
                    ? 'rgba(21, 128, 61, 0.12)'
                    : docHealth.overall_score >= 55
                      ? 'rgba(217, 119, 6, 0.14)'
                      : 'rgba(185, 28, 28, 0.12)',
                color:
                  docHealth.overall_score >= 80
                    ? 'var(--status-success)'
                    : docHealth.overall_score >= 55
                      ? 'var(--status-warning)'
                      : 'var(--status-danger)',
              }}
            >
              {docHealth.overall_score}%
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-[11px] text-[var(--text-muted)]">
            <div>
              <div className="flex justify-between">
                <span>{t.aiModal.healthFreshness}</span>
                <span className="font-mono">{docHealth.freshness_score}%</span>
              </div>
              <progress
                value={docHealth.freshness_score}
                max={100}
                aria-label={t.aiModal.healthFreshness}
                className="w-full h-1.5 mt-1 accent-[var(--accent)]"
              />
            </div>
            <div>
              <div className="flex justify-between">
                <span>{t.aiModal.healthIntegrity}</span>
                <span className="font-mono">{docHealth.integrity_score}%</span>
              </div>
              <progress
                value={docHealth.integrity_score}
                max={100}
                aria-label={t.aiModal.healthIntegrity}
                className="w-full h-1.5 mt-1 accent-[var(--accent)]"
              />
            </div>
            <div>
              <div className="flex justify-between">
                <span>{t.aiModal.healthCoverage}</span>
                <span className="font-mono">{docHealth.coverage_score}%</span>
              </div>
              <progress
                value={docHealth.coverage_score}
                max={100}
                aria-label={t.aiModal.healthCoverage}
                className="w-full h-1.5 mt-1 accent-[var(--accent)]"
              />
            </div>
          </div>
        </section>
      )}

      {/* Drift Sync Section */}
      <section
        className="rounded-xl border p-3 bg-[var(--bg-canvas)] space-y-2.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5 text-[var(--accent)]" />
            {t.aiModal.projectDriftTitle}
          </h3>
          {driftedPages.length > 0 && (
            <span
              className="text-[10.5px] font-medium px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: 'rgba(217, 119, 6, 0.14)',
                color: 'var(--status-warning)',
              }}
            >
              {t.workspace.driftPagesToSync(driftedPages.length)}
            </span>
          )}
        </div>

        {driftedPages.length === 0 ? (
          <p className="text-xs text-[var(--status-success)] inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            {t.aiModal.projectDriftHealthy}
          </p>
        ) : (
          <>
            <div className="space-y-1.5 max-h-44 overflow-y-auto scroller">
              {driftedPages.map((page) => {
                const checkId = `drift-${page.rel_path}`;
                const checked = selectedDriftPaths.has(page.rel_path);
                return (
                  <div
                    key={page.rel_path}
                    className="flex items-start gap-2 px-2.5 py-1.5 rounded-lg border bg-[var(--bg-surface)] text-xs"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <input
                      id={checkId}
                      type="checkbox"
                      disabled={running}
                      checked={checked}
                      onChange={() => toggleDriftPath(page.rel_path)}
                      className="mt-0.5 cursor-pointer"
                    />
                    <label htmlFor={checkId} className="flex-1 min-w-0 cursor-pointer">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{
                            backgroundColor:
                              page.severity === 'critical'
                                ? 'var(--status-danger)'
                                : 'var(--status-warning)',
                          }}
                        />
                        <span className="font-medium truncate text-[var(--text-primary)]">
                          {page.title}
                        </span>
                      </div>
                      <div className="font-mono text-[10.5px] text-[var(--text-muted)] truncate">
                        {page.rel_path}
                      </div>
                      <div className="text-[10.5px] text-[var(--text-secondary)] mt-0.5">
                        {t.workspace.pageDriftTooltip(
                          page.changed_files.length,
                          page.broken_refs.length
                        )}
                      </div>
                    </label>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              disabled={running || selectedDriftPaths.size === 0}
              onClick={() =>
                void onStartDriftSync(Array.from(selectedDriftPaths), autoApplyAutoPages)
              }
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {t.aiModal.syncSelectedDrift(selectedDriftPaths.size)}
            </button>
          </>
        )}
      </section>

      {/* Project Bootstrap Blueprint Section */}
      <section
        className="rounded-xl border p-3 bg-[var(--bg-canvas)] space-y-2.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
            {t.aiModal.projectBlueprintTitle}
          </h3>
          <button
            type="button"
            disabled={planning || running}
            onClick={() => void handleProposeBlueprint()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--accent)] disabled:opacity-50 cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {planning ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Sparkles className="w-3 h-3" />
            )}
            {planning ? t.aiModal.proposingBlueprint : t.aiModal.proposeBlueprint}
          </button>
        </div>

        {!plan && (
          <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
            {t.aiModal.projectBlueprintDesc}
          </p>
        )}

        {planError && (
          <div role="alert" className="text-xs text-[var(--status-danger)] break-words">
            {planError}
          </div>
        )}

        {plan && (
          <div className="space-y-2">
            <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
              {plan.summary}
            </p>

            <div className="space-y-1.5 max-h-56 overflow-y-auto scroller">
              {plan.pages.map((spec) => {
                const checkId = `bp-check-${spec.id}`;
                const titleId = `bp-title-${spec.id}`;
                return (
                  <div
                    key={spec.id}
                    className="p-2 rounded-lg border bg-[var(--bg-surface)] space-y-1.5"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex items-center gap-2">
                      <input
                        id={checkId}
                        type="checkbox"
                        disabled={running}
                        checked={spec.selected}
                        onChange={() => toggleBlueprintPage(spec.id)}
                        className="cursor-pointer shrink-0"
                      />
                      <label htmlFor={titleId} className="sr-only">
                        {spec.rel_path}
                      </label>
                      <input
                        id={titleId}
                        type="text"
                        disabled={running}
                        value={spec.title}
                        onChange={(e) => updateBlueprintTitle(spec.id, e.target.value)}
                        className="flex-1 min-w-0 px-2 py-0.5 rounded-md border text-xs font-medium bg-[var(--bg-canvas)]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                      <button
                        type="button"
                        disabled={running}
                        aria-pressed={spec.include_mermaid}
                        onClick={() => toggleBlueprintMermaid(spec.id)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium border cursor-pointer shrink-0 ${
                          spec.include_mermaid
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-transparent'
                            : 'text-[var(--text-muted)] bg-[var(--bg-canvas)]'
                        }`}
                        style={
                          spec.include_mermaid ? undefined : { borderColor: 'var(--border-subtle)' }
                        }
                      >
                        {t.aiModal.blueprintMermaidToggle}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pl-5 text-[10.5px] text-[var(--text-muted)]">
                      <span className="font-mono truncate">{spec.rel_path}</span>
                      <span className="px-1.5 rounded bg-[var(--bg-elevated)] font-mono">
                        {spec.managed}
                      </span>
                      <span>{t.aiModal.blueprintSourcesCount(spec.sources.length)}</span>
                      {spec.already_exists && (
                        <span
                          className="px-1.5 rounded"
                          style={{
                            backgroundColor: 'rgba(217, 119, 6, 0.14)',
                            color: 'var(--status-warning)',
                          }}
                        >
                          {t.aiModal.blueprintExistsBadge}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <input
                id={autoApplyId}
                type="checkbox"
                disabled={running}
                checked={autoApplyAutoPages}
                onChange={(e) => setAutoApplyAutoPages(e.target.checked)}
                className="cursor-pointer"
              />
              <label
                htmlFor={autoApplyId}
                className="text-[11px] text-[var(--text-secondary)] cursor-pointer"
              >
                {t.aiModal.autoApplyAutoPages}
              </label>
            </div>

            <button
              type="button"
              disabled={running || selectedBlueprintCount === 0}
              onClick={() => void onStartBootstrap(plan.pages, autoApplyAutoPages)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {t.aiModal.generateBlueprint(selectedBlueprintCount)}
            </button>
          </div>
        )}
      </section>

      {error && (
        <div
          role="alert"
          className="text-xs px-3 py-2 rounded-xl border text-[var(--status-danger)] break-words"
          style={{ borderColor: 'var(--status-danger)' }}
        >
          {error}
        </div>
      )}

      {/* Multi-Page DAG Progress + Review Center */}
      {tasks.length > 0 && (
        <section
          className="rounded-xl border p-3 bg-[var(--bg-canvas)] space-y-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <h3 className="font-semibold text-[var(--text-primary)]">
              {t.aiModal.reviewCenterTitle}
            </h3>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {completedCount}/{Math.max(totalTasks, tasks.length)}
            </span>
          </div>

          <progress
            value={completedCount}
            max={Math.max(1, totalTasks, tasks.length)}
            aria-label={t.aiModal.reviewCenterTitle}
            className="w-full h-1.5 accent-[var(--accent)]"
          />

          {/* Task rows (selectable to inspect + approval checkbox) */}
          <div className="space-y-1.5 max-h-48 overflow-y-auto scroller">
            {tasks.map((task) => {
              const isSelected = inspectedTask?.taskId === task.taskId;
              const isReady = task.state === 'ready_for_review' && Boolean(task.proposal);
              const checkId = `approve-${task.taskId}`;
              return (
                <div
                  key={task.taskId}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs transition-colors ${
                    isSelected
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                      : 'bg-[var(--bg-surface)]'
                  }`}
                  style={isSelected ? undefined : { borderColor: 'var(--border-subtle)' }}
                >
                  {isReady ? (
                    <input
                      id={checkId}
                      type="checkbox"
                      aria-label={task.label}
                      checked={approvedTaskIds.has(task.taskId)}
                      onChange={() => toggleApprovedTask(task.taskId)}
                      className="cursor-pointer shrink-0"
                    />
                  ) : (
                    <span className="w-3.5 flex justify-center shrink-0">
                      {task.state === 'running' ||
                      task.state === 'verifying' ||
                      task.state === 'repairing' ? (
                        <Loader2 className="w-3 h-3 animate-spin text-[var(--accent)]" />
                      ) : task.state === 'applied' ? (
                        <CheckCircle2 className="w-3 h-3 text-[var(--status-success)]" />
                      ) : task.state === 'failed' || task.state === 'cancelled' ? (
                        <XCircle className="w-3 h-3 text-[var(--status-danger)]" />
                      ) : (
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)]" />
                      )}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => setInspectedTaskId(task.taskId)}
                    className="flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <div className="font-medium truncate text-[var(--text-primary)]">
                      {task.label}
                    </div>
                    {task.relPath && (
                      <div className="font-mono text-[10px] text-[var(--text-muted)] truncate">
                        {task.relPath}
                      </div>
                    )}
                  </button>

                  <span className="text-[10.5px] font-medium shrink-0 text-[var(--text-secondary)]">
                    {stateLabel(task.state)}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Focused Proposal Preview */}
          {inspectedTask && (
            <div className="space-y-2 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              {inspectedTask.error && (
                <div
                  role="alert"
                  className="flex items-start gap-1.5 text-xs text-[var(--status-danger)]"
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span className="break-words">{inspectedTask.error}</span>
                </div>
              )}

              {inspectedTask.proposal?.verification && (
                <SensorBadgeBar report={inspectedTask.proposal.verification} />
              )}

              {inspectedTask.proposal && (
                <>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-[var(--text-muted)] truncate">
                      {inspectedTask.proposal.result.provider_used} ·{' '}
                      {inspectedTask.proposal.result.model_used}
                    </span>
                    <div
                      role="tablist"
                      className="inline-flex rounded-lg border p-0.5 bg-[var(--bg-surface)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={previewMode === 'preview'}
                        onClick={() => setPreviewMode('preview')}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] cursor-pointer ${
                          previewMode === 'preview'
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        <Eye className="w-3 h-3" />
                        {t.aiModal.viewPreview}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={previewMode === 'source'}
                        onClick={() => setPreviewMode('source')}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] cursor-pointer ${
                          previewMode === 'source'
                            ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        <FileCode2 className="w-3 h-3" />
                        Markdown
                      </button>
                    </div>
                  </div>

                  {previewMode === 'preview' ? (
                    <div
                      className="max-h-64 overflow-y-auto scroller rounded-xl border bg-[var(--bg-surface)] p-3 text-sm"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <MarkdownReader
                        repoPath={repoPath}
                        relPath={inspectedTask.relPath ?? 'docs/preview.md'}
                        body={inspectedTask.proposal.result.markdown_body}
                      />
                    </div>
                  ) : (
                    <pre
                      className="max-h-64 overflow-y-auto scroller rounded-xl border bg-[var(--bg-surface)] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      {inspectedTask.proposal.result.markdown_body}
                    </pre>
                  )}
                </>
              )}
            </div>
          )}

          {applyError && (
            <div role="alert" className="text-xs text-[var(--status-danger)] break-words">
              {applyError}
            </div>
          )}

          {/* Review Center Batch Actions */}
          {!running && (readyTasks.length > 0 || failedTasks.length > 0) && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {failedTasks.length > 0 &&
                activeRunId &&
                (runStatus === 'partial_failure' ||
                  runStatus === 'failed' ||
                  runStatus === 'cancelled') && (
                  <button
                    type="button"
                    onClick={() => void onRetryFailed(activeRunId, autoApplyAutoPages)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--status-warning)] cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {t.aiModal.retryFailed(failedTasks.length)}
                  </button>
                )}

              {readyTasks.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={applying || approvedItems.length === 0}
                    onClick={() => void handleApplyBatch(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] disabled:opacity-45 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Check className="w-3.5 h-3.5 text-[var(--accent)]" />
                    {t.aiModal.applySelected(approvedItems.length)}
                  </button>
                  <button
                    type="button"
                    disabled={applying || approvedItems.length === 0}
                    onClick={() => void handleApplyBatch(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    <GitCommit className="w-3.5 h-3.5" />
                    {t.aiModal.applyAndCommit(approvedItems.length)}
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
