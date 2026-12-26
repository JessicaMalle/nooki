import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  FileCode2,
  FilePlus,
  Layers,
  Loader2,
  Minimize2,
  RefreshCw,
  Settings,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import { MarkdownReader } from '@/components/editor/MarkdownReader';
import { ProjectHarnessTab, type MultiTaskItem } from '@/components/harness/ProjectHarnessTab';
import { RunHistoryTab } from '@/components/harness/RunHistoryTab';
import { SensorBadgeBar } from '@/components/harness/SensorBadgeBar';
import { useI18n } from '@/i18n';
import { buildDocNookAiPrompt } from '@/lib/aiPrompt';
import { computeLineDiff } from '@/lib/diff';
import { api } from '@/lib/tauri';
import type {
  AiDocResult,
  AiRole,
  ApplyProposalsResult,
  BlueprintPageSpec,
  DocHealthReport,
  DocPageMeta,
  DocProvenance,
  HarnessEvent,
  PageProposal,
  RepoIndexSummary,
  RunKind,
  RunStatus,
  VerificationReport,
} from '@/types';

export type DrawerTab = 'edit' | 'generate' | 'project' | 'history';

interface ActivityItem {
  id: number;
  label: string;
  detail?: string | null;
}

interface RunDrawerProps {
  open: boolean;
  repoId: string;
  repoPath: string;
  repoName: string;
  activeRelPath: string | null;
  currentBody: string;
  initialInstruction?: string | null;
  initialTab?: DrawerTab | null;
  docHealth?: DocHealthReport | null;
  availableDirs: Array<{ path: string; label: string }>;
  onOpen: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
  onApplyEdit: (targetRelPath: string, nextBody: string, provenance?: DocProvenance | null) => void;
  onCreatedPage: (relPath: string) => void;
  onProposalsApplied?: (result: ApplyProposalsResult, openCommitModal: boolean) => void;
  onAutoAppliedChange?: () => void;
}

function formatDuration(ms: number): string {
  const secs = ms / 1000;
  return secs < 10 ? `${secs.toFixed(1)}s` : `${Math.round(secs)}s`;
}

export function RunDrawer({
  open,
  repoId,
  repoPath,
  repoName,
  activeRelPath,
  currentBody,
  initialInstruction,
  initialTab,
  docHealth = null,
  availableDirs,
  onOpen,
  onClose,
  onOpenSettings,
  onApplyEdit,
  onCreatedPage,
  onProposalsApplied,
  onAutoAppliedChange,
}: RunDrawerProps) {
  const { t, locale } = useI18n();
  const instructionId = useId();
  const sectionSelectId = useId();
  const titleInputId = useId();

  const [minimized, setMinimized] = useState(false);
  const [tab, setTab] = useState<DrawerTab>(
    initialTab ?? (activeRelPath ? 'edit' : 'generate')
  );
  const [role, setRole] = useState<AiRole>(activeRelPath ? 'fast' : 'reasoning');
  const [instruction, setInstruction] = useState('');
  const [sectionDir, setSectionDir] = useState(availableDirs[0]?.path || 'docs');

  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [activeRunKind, setActiveRunKind] = useState<RunKind | null>(null);
  const [activeRunStatus, setActiveRunStatus] = useState<RunStatus | null>(null);
  const [runTargetPath, setRunTargetPath] = useState<string | null>(null);
  const [runOriginBody, setRunOriginBody] = useState('');
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);

  const [streamedText, setStreamedText] = useState('');
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [result, setResult] = useState<AiDocResult | null>(null);
  const [singleProposal, setSingleProposal] = useState<PageProposal | null>(null);
  const [liveVerification, setLiveVerification] = useState<VerificationReport | null>(null);
  const [previewMode, setPreviewMode] = useState<'diff' | 'preview'>('diff');
  const [genTitle, setGenTitle] = useState('');
  const [genIcon, setGenIcon] = useState('📄');
  const [error, setError] = useState<string | null>(null);
  const [copiedRules, setCopiedRules] = useState(false);
  const [indexSummary, setIndexSummary] = useState<RepoIndexSummary | null>(null);

  // Multi-page DAG run state (Bootstrap & Drift Sync)
  const [multiTasks, setMultiTasks] = useState<MultiTaskItem[]>([]);
  const [multiTotalTasks, setMultiTotalTasks] = useState(0);
  const [multiError, setMultiError] = useState<string | null>(null);
  const [historyRefreshTick, setHistoryRefreshTick] = useState(0);

  const activeRunIdRef = useRef<string | null>(null);
  const activeRunKindRef = useRef<RunKind | null>(null);
  const activitySeqRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const streamBoxRef = useRef<HTMLPreElement | null>(null);
  const onAutoAppliedChangeRef = useRef(onAutoAppliedChange);

  activeRunIdRef.current = activeRunId;
  activeRunKindRef.current = activeRunKind;
  onAutoAppliedChangeRef.current = onAutoAppliedChange;

  // Reset draft only when switching repository (not when minimizing or navigating pages)
  useEffect(() => {
    setActiveRunId(null);
    setActiveRunKind(null);
    setActiveRunStatus(null);
    setRunning(false);
    setCancelling(false);
    setStreamedText('');
    setActivities([]);
    setFallbackNotice(null);
    setStatusMessage(null);
    setResult(null);
    setSingleProposal(null);
    setLiveVerification(null);
    setError(null);
    setIndexSummary(null);
    setMultiTasks([]);
    setMultiTotalTasks(0);
    setMultiError(null);
  }, [repoId]);

  // Warm the incremental AST SQLite index quietly when the drawer opens
  useEffect(() => {
    if (!open || !api.getRepoIndexSummary) return;
    let cancelled = false;
    api
      .getRepoIndexSummary(repoId)
      .then((summary) => {
        if (!cancelled) setIndexSummary(summary);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, repoId]);

  // Restore latest persisted multi-page run (checkpoint / Review Center) if no active run loaded
  useEffect(() => {
    if (!open || !api.getLatestHarnessRun || running || multiTasks.length > 0) return;
    let cancelled = false;
    api
      .getLatestHarnessRun(repoId)
      .then((snap) => {
        if (cancelled || !snap || snap.tasks.length === 0) return;
        const hasPendingReviewOrFailure = snap.tasks.some(
          (tk) =>
            tk.state === 'ready_for_review' || tk.state === 'failed' || tk.state === 'cancelled'
        );
        if (!hasPendingReviewOrFailure) return;
        setActiveRunId(snap.run_id);
        setActiveRunKind(snap.kind);
        setActiveRunStatus(snap.status);
        setMultiTotalTasks(snap.tasks.length);
        setMultiTasks(
          snap.tasks.map((tk) => ({
            taskId: tk.task_id,
            label: tk.label,
            relPath: tk.rel_path,
            sectionDir: tk.section_dir,
            state: tk.state,
            proposal: tk.proposal,
            error: tk.error,
          }))
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, repoId, running, multiTasks.length]);

  // Sync tab / instruction when opened from toolbar or drift badge
  useEffect(() => {
    if (!open) return;
    setMinimized(false);
    if (initialTab) {
      setTab(initialTab);
      if (initialTab === 'edit') setRole('fast');
      if (initialTab === 'generate') setRole('reasoning');
      return;
    }
    if (initialInstruction) {
      setTab(activeRelPath ? 'edit' : 'generate');
      setRole(activeRelPath ? 'fast' : 'reasoning');
      setInstruction(initialInstruction);
    } else if (!running && !result && multiTasks.length === 0) {
      setTab(activeRelPath ? 'edit' : 'generate');
      setRole(activeRelPath ? 'fast' : 'reasoning');
    }
  }, [open, initialTab, initialInstruction, activeRelPath, running, result, multiTasks.length]);

  useEffect(() => {
    setSectionDir((current) =>
      availableDirs.some((dir) => dir.path === current)
        ? current
        : availableDirs[0]?.path || 'docs'
    );
  }, [availableDirs]);

  // Live elapsed timer while running
  useEffect(() => {
    if (!running) return;
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      if (startedAtRef.current !== null) {
        setElapsedMs(Date.now() - startedAtRef.current);
      }
    }, 200);
    return () => window.clearInterval(id);
  }, [running]);

  // Auto-scroll streaming log
  useEffect(() => {
    const el = streamBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [streamedText]);

  // Subscribe to backend `harness://event` stream (single-page + multi-page DAG)
  useEffect(() => {
    const unlistenPromise = listen<HarnessEvent>('harness://event', (event) => {
      const payload = event.payload;
      if (!activeRunIdRef.current || payload.run_id !== activeRunIdRef.current) return;

      const isMulti =
        activeRunKindRef.current === 'bootstrap' || activeRunKindRef.current === 'drift_sync';

      switch (payload.type) {
        case 'run_started':
          setActiveRunKind(payload.kind);
          activeRunKindRef.current = payload.kind;
          if (payload.kind === 'bootstrap' || payload.kind === 'drift_sync') {
            setMultiTotalTasks(payload.total_tasks);
          }
          break;
        case 'task_state_changed':
          if (isMulti) {
            setMultiTasks((prev) => {
              const idx = prev.findIndex((item) => item.taskId === payload.task_id);
              if (idx === -1) {
                return [
                  ...prev,
                  {
                    taskId: payload.task_id,
                    label: payload.label,
                    relPath: null,
                    sectionDir: null,
                    state: payload.state,
                    proposal: null,
                    error: null,
                  },
                ];
              }
              const next = [...prev];
              next[idx] = { ...next[idx], label: payload.label, state: payload.state };
              return next;
            });
          }
          break;
        case 'activity':
          setActivities((prev) => [
            ...prev.slice(-30),
            {
              id: ++activitySeqRef.current,
              label: payload.label,
              detail: payload.detail,
            },
          ]);
          break;
        case 'token_delta':
          if (!isMulti) {
            setStreamedText((prev) => prev + payload.delta);
          }
          break;
        case 'sensor_report':
          if (!isMulti) {
            setLiveVerification(payload.report);
          }
          break;
        case 'fallback_triggered':
          setFallbackNotice(payload.reason);
          setStatusMessage(t.aiModal.fallbackBadge);
          setActivities((prev) => [
            ...prev.slice(-30),
            {
              id: ++activitySeqRef.current,
              label: t.aiModal.fallbackBadge,
              detail: payload.reason,
            },
          ]);
          break;
        case 'task_completed': {
          if (isMulti) {
            setMultiTasks((prev) => {
              const idx = prev.findIndex((item) => item.taskId === payload.task_id);
              const nextState = payload.proposal.auto_applied ? 'applied' : 'ready_for_review';
              const updatedItem: MultiTaskItem = {
                taskId: payload.task_id,
                label:
                  payload.proposal.result.title ||
                  payload.proposal.rel_path ||
                  (idx >= 0 ? prev[idx].label : 'Documentation'),
                relPath: payload.proposal.rel_path,
                sectionDir: payload.proposal.section_dir,
                state: nextState,
                proposal: payload.proposal,
                error: null,
              };
              if (idx === -1) return [...prev, updatedItem];
              const next = [...prev];
              next[idx] = updatedItem;
              return next;
            });
            if (payload.proposal.auto_applied) {
              onAutoAppliedChangeRef.current?.();
            }
          } else {
            const docRes = payload.proposal.result;
            setResult(docRes);
            setSingleProposal(payload.proposal);
            setLiveVerification(payload.proposal.verification ?? null);
            setPreviewMode(payload.proposal.rel_path ? 'diff' : 'preview');
            if (!payload.proposal.rel_path) {
              setGenTitle(docRes.title || 'Documentation');
              setGenIcon(docRes.icon || '📄');
            }
            setStatusMessage(t.aiModal.readyBadge);
          }
          break;
        }
        case 'task_failed':
          if (isMulti) {
            setMultiTasks((prev) => {
              const idx = prev.findIndex((item) => item.taskId === payload.task_id);
              if (idx === -1) {
                return [
                  ...prev,
                  {
                    taskId: payload.task_id,
                    label: payload.task_id,
                    relPath: null,
                    sectionDir: null,
                    state: 'failed',
                    proposal: null,
                    error: payload.error,
                  },
                ];
              }
              const next = [...prev];
              next[idx] = { ...next[idx], state: 'failed', error: payload.error };
              return next;
            });
          } else {
            setError(payload.error);
          }
          break;
        case 'run_finished':
          setRunning(false);
          setCancelling(false);
          setActiveRunStatus(payload.status);
          setElapsedMs(payload.elapsed_ms);
          setHistoryRefreshTick((tick) => tick + 1);
          if (payload.status === 'cancelled') {
            setStatusMessage(t.aiModal.cancelled);
          } else if (isMulti) {
            setStatusMessage(t.aiModal.readyBadge);
          }
          break;
        default:
          break;
      }
    });

    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, [t]);

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(buildDocNookAiPrompt(repoName, locale));
      setCopiedRules(true);
      window.setTimeout(() => setCopiedRules(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const selectTab = (next: DrawerTab) => {
    if (running) return;
    setTab(next);
    if (next === 'edit') setRole('fast');
    if (next === 'generate') setRole('reasoning');
    if (next !== 'project') {
      setResult(null);
      setSingleProposal(null);
      setLiveVerification(null);
      setError(null);
      setFallbackNotice(null);
      setStatusMessage(null);
    }
  };

  const diffLines = useMemo(() => {
    if (!result || tab !== 'edit') return [];
    return computeLineDiff(runOriginBody, result.markdown_body);
  }, [result, tab, runOriginBody]);

  const runAgent = async (customPrompt?: string) => {
    const promptToRun = (customPrompt ?? instruction).trim();
    if (!promptToRun || savingRef.current || running) return;
    if (tab === 'edit' && !activeRelPath) return;

    setError(null);
    setResult(null);
    setSingleProposal(null);
    setLiveVerification(null);
    setStreamedText('');
    setActivities([]);
    setFallbackNotice(null);
    setStatusMessage(null);
    setCancelling(false);
    setRunning(true);

    try {
      if (tab === 'edit' && activeRelPath) {
        setRunTargetPath(activeRelPath);
        setRunOriginBody(currentBody);
        setActiveRunKind('edit_page');
        activeRunKindRef.current = 'edit_page';
        const started = await api.startAiEditJob({
          repoId,
          relPath: activeRelPath,
          currentBody,
          instruction: promptToRun,
          role,
        });
        activeRunIdRef.current = started.run_id;
        setActiveRunId(started.run_id);
      } else {
        setRunTargetPath(null);
        setRunOriginBody('');
        setActiveRunKind('generate_page');
        activeRunKindRef.current = 'generate_page';
        const started = await api.startAiGenerateJob({
          repoId,
          sectionDir,
          instruction: promptToRun,
          role,
        });
        activeRunIdRef.current = started.run_id;
        setActiveRunId(started.run_id);
      }
    } catch (e) {
      setRunning(false);
      setError(String(e));
    }
  };

  const handleStartBootstrap = async (pages: BlueprintPageSpec[], autoApply: boolean) => {
    if (running) return;
    const selected = pages.filter((p) => p.selected);
    if (selected.length === 0) return;

    setMultiError(null);
    setActivities([]);
    setFallbackNotice(null);
    setActiveRunKind('bootstrap');
    activeRunKindRef.current = 'bootstrap';
    setActiveRunStatus('running');
    setMultiTotalTasks(selected.length);
    setMultiTasks(
      selected.map((p, idx) => ({
        taskId: `pending:${idx + 1}`,
        label: p.title,
        relPath: p.rel_path,
        sectionDir: p.section_dir,
        state: 'queued',
        proposal: null,
        error: null,
      }))
    );
    setCancelling(false);
    setRunning(true);

    try {
      const started = await api.startBootstrapRun({
        repoId,
        pages,
        autoApplyAutoPages: autoApply,
      });
      activeRunIdRef.current = started.run_id;
      setActiveRunId(started.run_id);
      setMultiTasks(
        selected.map((p, idx) => ({
          taskId: `${started.run_id}:${idx + 1}`,
          label: p.title,
          relPath: p.rel_path,
          sectionDir: p.section_dir,
          state: 'queued',
          proposal: null,
          error: null,
        }))
      );
    } catch (e) {
      setRunning(false);
      setMultiError(String(e));
      setMultiTasks([]);
    }
  };

  const handleStartDriftSync = async (relPaths: string[], autoApply: boolean) => {
    if (running || relPaths.length === 0) return;
    setMultiError(null);
    setActivities([]);
    setFallbackNotice(null);
    setActiveRunKind('drift_sync');
    activeRunKindRef.current = 'drift_sync';
    setActiveRunStatus('running');
    setMultiTotalTasks(relPaths.length);
    setMultiTasks([]);
    setCancelling(false);
    setRunning(true);

    try {
      const started = await api.startDriftSyncRun({
        repoId,
        relPaths,
        autoApplyAutoPages: autoApply,
      });
      activeRunIdRef.current = started.run_id;
      setActiveRunId(started.run_id);
    } catch (e) {
      setRunning(false);
      setMultiError(String(e));
    }
  };

  const handleRetryFailed = async (failedRunId: string, autoApply: boolean) => {
    if (running) return;
    setMultiError(null);
    setActivities([]);
    setActiveRunStatus('running');
    setMultiTasks([]);
    setCancelling(false);
    setRunning(true);

    try {
      const started = await api.retryFailedHarnessRun({
        repoId,
        failedRunId,
        autoApplyAutoPages: autoApply,
      });
      activeRunIdRef.current = started.run_id;
      setActiveRunId(started.run_id);
      if (!activeRunKindRef.current) {
        activeRunKindRef.current = 'bootstrap';
        setActiveRunKind('bootstrap');
      }
    } catch (e) {
      setRunning(false);
      setMultiError(String(e));
    }
  };

  const handleCancelRun = async () => {
    const runId = activeRunIdRef.current;
    if (!runId || cancelling) return;
    setCancelling(true);
    try {
      await api.cancelHarnessJob(runId);
    } catch {
      // best effort
    }
  };

  const handleApply = async () => {
    if (!result || savingRef.current) return;
    if (tab === 'edit') {
      const target = runTargetPath ?? activeRelPath;
      if (!target) return;
      if (singleProposal?.provenance) {
        onApplyEdit(target, result.markdown_body, singleProposal.provenance);
      } else {
        onApplyEdit(target, result.markdown_body);
      }
      setResult(null);
      setSingleProposal(null);
      setLiveVerification(null);
      setStreamedText('');
      onClose();
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const title = genTitle.trim() || result.title || 'Documentation';
      const icon = genIcon.trim() || result.icon || '📄';
      const meta: DocPageMeta = {
        title,
        icon,
        status: 'draft',
        order: 20,
        tags: result.tags ?? [],
        docnook: singleProposal?.provenance ?? null,
      };
      const relPath = await api.createPageWithContent({
        repoId,
        parentDir: sectionDir,
        title,
        icon,
        body: result.markdown_body,
        frontmatter: meta,
      });
      setResult(null);
      setSingleProposal(null);
      setLiveVerification(null);
      setStreamedText('');
      onCreatedPage(relPath);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleCloseDrawer = () => {
    if (running || result || multiTasks.some((tk) => tk.state === 'ready_for_review')) {
      setMinimized(true);
      onClose();
    } else {
      setMinimized(false);
      onClose();
    }
  };

  const editPresets = [
    { label: t.aiModal.presetSyncCode, prompt: t.aiModal.presetSyncCodePrompt },
    { label: t.aiModal.presetPolish, prompt: t.aiModal.presetPolishPrompt },
    { label: t.aiModal.presetTranslate, prompt: t.aiModal.presetTranslatePrompt },
  ];

  const generatePresets = [
    { label: t.aiModal.presetArch, prompt: t.aiModal.presetArchPrompt },
    { label: t.aiModal.presetGuide, prompt: t.aiModal.presetGuidePrompt },
    { label: t.aiModal.presetRef, prompt: t.aiModal.presetRefPrompt },
  ];

  const presets = tab === 'edit' ? editPresets : generatePresets;
  const latestActivity = activities[activities.length - 1];
  const hasReadyMulti = multiTasks.some((tk) => tk.state === 'ready_for_review');

  // Calm floating bottom-right status pill when drawer is closed/minimized but a job is running or ready
  if (!open || minimized) {
    if (!running && !result && !hasReadyMulti) return null;
    return (
      <div
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2.5 pl-3.5 pr-2 py-2 rounded-full border bg-[var(--bg-surface)] shadow-xl text-xs"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        <button
          type="button"
          onClick={() => {
            setMinimized(false);
            onOpen();
          }}
          className="inline-flex items-center gap-2 text-left cursor-pointer"
        >
          {running ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
          ) : (
            <Sparkles className="w-3.5 h-3.5 text-[var(--status-success)] shrink-0" />
          )}
          <span className="font-medium text-[var(--text-primary)]">
            {running ? t.aiModal.runningBadge : t.aiModal.readyBadge}
          </span>
          {running && (
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {formatDuration(elapsedMs)}
            </span>
          )}
        </button>

        {running && (
          <button
            type="button"
            disabled={cancelling}
            onClick={() => void handleCancelRun()}
            aria-label={t.aiModal.stopRun}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--status-danger)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Square className="w-2.5 h-2.5 fill-current" />
            {t.aiModal.stopRun}
          </button>
        )}
      </div>
    );
  }

  return (
    <aside
      aria-label={t.aiModal.title}
      className="w-[460px] max-w-[48vw] shrink-0 h-full border-l bg-[var(--bg-surface)] flex flex-col shadow-xl"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      {/* Drawer Header */}
      <div
        className="h-12 shrink-0 flex items-center justify-between px-4 border-b"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <h2 className="text-sm font-semibold truncate">{t.aiModal.title}</h2>
          {running && (
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
              {formatDuration(elapsedMs)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={t.aiModal.openSettings}
            title={t.aiModal.openSettings}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setMinimized(true);
              onClose();
            }}
            aria-label={t.aiModal.minimize}
            title={t.aiModal.minimize}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <Minimize2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleCloseDrawer}
            aria-label={t.common.close}
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Polite status announcements (meaningful transitions only, never per-token spam) */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {statusMessage ?? ''}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto scroller p-4 space-y-4">
        {indexSummary && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] text-[11px] font-mono text-[var(--text-muted)]">
            <span className="truncate">
              {t.aiModal.indexReady(
                indexSummary.stats.total_files,
                indexSummary.stats.total_symbols,
                indexSummary.stats.elapsed_ms
              )}
            </span>
          </div>
        )}

        {/* Mode Tabs */}
        <div
          role="tablist"
          aria-label={t.aiModal.title}
          className="flex gap-1 p-1 rounded-xl bg-[var(--bg-elevated)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'edit'}
            disabled={running}
            onClick={() => selectTab('edit')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 ${
              tab === 'edit'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Wand2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span className="truncate">{t.aiModal.tabEdit}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'generate'}
            disabled={running}
            onClick={() => selectTab('generate')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 ${
              tab === 'generate'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <FilePlus className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span className="truncate">{t.aiModal.tabGenerate}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'project'}
            disabled={running}
            onClick={() => selectTab('project')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 ${
              tab === 'project'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span className="truncate">{t.aiModal.tabProject}</span>
            {docHealth && docHealth.drifted_pages > 0 && (
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{
                  backgroundColor:
                    docHealth.critical_drift_pages > 0
                      ? 'var(--status-danger)'
                      : 'var(--status-warning)',
                }}
              />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            disabled={running}
            onClick={() => selectTab('history')}
            aria-label={t.aiModal.tabHistory}
            title={t.aiModal.tabHistory}
            className={`flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer disabled:opacity-60 shrink-0 ${
              tab === 'history'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          </button>
        </div>

        {tab === 'history' ? (
          <RunHistoryTab repoId={repoId} refreshTrigger={historyRefreshTick} />
        ) : tab === 'project' ? (
          <ProjectHarnessTab
            repoId={repoId}
            repoPath={repoPath}
            docHealth={docHealth}
            running={running}
            activeRunId={activeRunId}
            runKind={activeRunKind}
            runStatus={activeRunStatus}
            tasks={multiTasks}
            totalTasks={multiTotalTasks}
            error={multiError}
            onStartBootstrap={handleStartBootstrap}
            onStartDriftSync={handleStartDriftSync}
            onRetryFailed={handleRetryFailed}
            onAppliedProposals={(applied, openCommitModal) => {
              setMultiTasks((prev) =>
                prev.map((tk) =>
                  tk.relPath && applied.applied_paths.includes(tk.relPath)
                    ? { ...tk, state: 'applied' }
                    : tk
                )
              );
              onProposalsApplied?.(applied, openCommitModal);
            }}
          />
        ) : tab === 'edit' && !activeRelPath ? (
          <div className="py-6 text-center text-xs text-[var(--text-secondary)]">
            {t.aiModal.noPageWarning}
          </div>
        ) : (
          <>
            {/* Target context + Role profile */}
            <div className="flex items-center justify-between gap-2 text-xs">
              {tab === 'edit' && activeRelPath ? (
                <span className="font-mono text-[11px] text-[var(--text-muted)] truncate">
                  {activeRelPath}
                </span>
              ) : (
                <div className="flex-1 min-w-0">
                  <label htmlFor={sectionSelectId} className="sr-only">
                    {t.aiModal.targetSection}
                  </label>
                  <select
                    id={sectionSelectId}
                    disabled={running}
                    value={sectionDir}
                    onChange={(e) => setSectionDir(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border text-xs bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {availableDirs.map((d) => (
                      <option key={d.path} value={d.path}>
                        {d.label} ({d.path})
                      </option>
                    ))}
                    {!availableDirs.some((d) => d.path === 'docs') && (
                      <option value="docs">docs/</option>
                    )}
                  </select>
                </div>
              )}

              <div
                className="inline-flex rounded-lg border p-0.5 bg-[var(--bg-canvas)] shrink-0"
                style={{ borderColor: 'var(--border-subtle)' }}
                role="group"
                aria-label={t.aiModal.roleLabel}
              >
                <button
                  type="button"
                  disabled={running}
                  onClick={() => setRole('fast')}
                  aria-pressed={role === 'fast'}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                    role === 'fast'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t.aiModal.roleFast}
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => setRole('reasoning')}
                  aria-pressed={role === 'reasoning'}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                    role === 'reasoning'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {t.aiModal.roleReasoning}
                </button>
              </div>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={running}
                  onClick={() => {
                    setInstruction(p.prompt);
                    void runAgent(p.prompt);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] transition-colors disabled:opacity-50 cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Sparkles className="w-3 h-3 text-[var(--accent)]" />
                  {p.label}
                </button>
              ))}
            </div>

            {/* Instruction textarea */}
            <div>
              <label
                htmlFor={instructionId}
                className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
              >
                {t.aiModal.instructionLabel}
              </label>
              <textarea
                id={instructionId}
                rows={3}
                disabled={running}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void runAgent();
                  }
                }}
                placeholder={
                  tab === 'edit' ? t.aiModal.editPlaceholder : t.aiModal.generatePlaceholder
                }
                className="w-full px-3 py-2 rounded-xl border text-xs leading-relaxed bg-[var(--bg-canvas)] resize-none outline-none focus:border-[var(--accent)] disabled:opacity-60"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            {fallbackNotice && (
              <div
                className="flex items-start gap-2 text-xs px-3 py-2 rounded-xl border"
                style={{
                  borderColor: 'rgba(217, 119, 6, 0.45)',
                  backgroundColor: 'rgba(217, 119, 6, 0.08)',
                  color: 'var(--status-warning)',
                }}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{fallbackNotice}</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="text-xs px-3 py-2.5 rounded-xl border text-[var(--status-danger)] break-words"
                style={{ borderColor: 'var(--status-danger)' }}
              >
                {error}
              </div>
            )}

            {/* Live Streaming & Activity Trace */}
            {running && (
              <div
                className="rounded-xl border bg-[var(--bg-canvas)] overflow-hidden"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div
                  className="flex items-center justify-between gap-2 px-3 py-2 border-b bg-[var(--bg-elevated)] text-xs"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)] shrink-0" />
                    <span className="truncate font-medium text-[var(--text-primary)]">
                      {latestActivity?.label ?? t.aiModal.running}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                    {formatDuration(elapsedMs)}
                  </span>
                </div>

                {streamedText && (
                  <pre
                    ref={streamBoxRef}
                    className="max-h-56 overflow-y-auto scroller p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]"
                  >
                    {streamedText}
                  </pre>
                )}

                {activities.length > 0 && (
                  <details
                    className="border-t px-3 py-1.5 text-[11px]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <summary className="cursor-pointer select-none text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-1">
                      <ChevronRight className="w-3 h-3" />
                      {t.aiModal.activityLog} ({activities.length})
                    </summary>
                    <ul className="mt-1.5 space-y-1 text-[var(--text-secondary)]">
                      {activities.map((item) => (
                        <li key={item.id} className="font-mono truncate">
                          • {item.label}
                          {item.detail ? ` — ${item.detail}` : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}

            {/* Final Proposal Preview (Sensors + Diff or Rendered Markdown+Mermaid) */}
            {result && !running && (
              <div className="space-y-3 pt-1">
                {liveVerification && <SensorBadgeBar report={liveVerification} />}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-mono text-[10.5px]">
                      {result.provider_used} · {result.model_used}
                    </span>
                    {result.elapsed_ms ? (
                      <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                        {formatDuration(result.elapsed_ms)}
                      </span>
                    ) : null}
                    {result.used_fallback && (
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-medium"
                        style={{
                          backgroundColor: 'rgba(217, 119, 6, 0.14)',
                          color: 'var(--status-warning)',
                        }}
                      >
                        {t.aiModal.fallbackBadge}
                      </span>
                    )}
                  </div>

                  <div
                    role="tablist"
                    className="inline-flex rounded-lg border p-0.5 bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={previewMode === 'diff'}
                      onClick={() => setPreviewMode('diff')}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] cursor-pointer ${
                        previewMode === 'diff'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      <FileCode2 className="w-3 h-3" />
                      {t.aiModal.viewDiff}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={previewMode === 'preview'}
                      onClick={() => setPreviewMode('preview')}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] cursor-pointer ${
                        previewMode === 'preview'
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      <Eye className="w-3 h-3" />
                      {t.aiModal.viewPreview}
                    </button>
                  </div>
                </div>

                {tab === 'generate' && (
                  <div className="grid grid-cols-[56px_1fr] gap-2">
                    <input
                      type="text"
                      aria-label={t.newPageModal.iconLabel}
                      value={genIcon}
                      onChange={(e) => setGenIcon(e.target.value)}
                      className="px-2 py-1.5 rounded-xl border text-center text-base bg-[var(--bg-canvas)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    />
                    <div>
                      <label htmlFor={titleInputId} className="sr-only">
                        {t.aiModal.generatedTitleLabel}
                      </label>
                      <input
                        id={titleInputId}
                        type="text"
                        value={genTitle}
                        onChange={(e) => setGenTitle(e.target.value)}
                        placeholder={t.aiModal.generatedTitleLabel}
                        className="w-full px-3 py-1.5 rounded-xl border text-xs font-medium bg-[var(--bg-canvas)]"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      />
                    </div>
                  </div>
                )}

                {previewMode === 'preview' ? (
                  <div
                    className="max-h-80 overflow-y-auto scroller rounded-xl border bg-[var(--bg-canvas)] p-4 text-sm"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <MarkdownReader
                      repoPath={repoPath}
                      relPath={runTargetPath ?? `${sectionDir}/preview.md`}
                      body={result.markdown_body}
                    />
                  </div>
                ) : tab === 'edit' ? (
                  <div
                    className="max-h-80 overflow-y-auto scroller rounded-xl border bg-[var(--bg-canvas)] p-2.5 font-mono text-[11px] leading-relaxed"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {diffLines.map((line, idx) => (
                      <div
                        key={idx}
                        className="px-1.5 whitespace-pre-wrap break-words"
                        style={{
                          backgroundColor:
                            line.type === 'add'
                              ? 'rgba(21, 128, 61, 0.14)'
                              : line.type === 'del'
                                ? 'rgba(185, 28, 28, 0.14)'
                                : 'transparent',
                          color:
                            line.type === 'add'
                              ? 'var(--status-success)'
                              : line.type === 'del'
                                ? 'var(--status-danger)'
                                : 'var(--text-secondary)',
                        }}
                      >
                        {line.type === 'add' ? '+ ' : line.type === 'del' ? '- ' : '  '}
                        {line.text}
                      </div>
                    ))}
                  </div>
                ) : (
                  <pre
                    className="max-h-80 overflow-y-auto scroller rounded-xl border bg-[var(--bg-canvas)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    {result.markdown_body}
                  </pre>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Drawer Footer */}
      <div
        className="shrink-0 px-4 py-3 border-t flex items-center justify-between gap-2 bg-[var(--bg-surface)]"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <button
          type="button"
          onClick={() => void handleCopyRules()}
          title={t.workspace.copyAiPromptTooltip}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {copiedRules ? (
            <Check className="w-3.5 h-3.5 text-[var(--status-success)]" />
          ) : (
            <Copy className="w-3.5 h-3.5 text-[var(--accent)]" />
          )}
          <span>{copiedRules ? t.common.copied : t.workspace.copyAiPrompt}</span>
        </button>

        <div className="flex items-center gap-2">
          {running ? (
            <button
              type="button"
              disabled={cancelling}
              onClick={() => void handleCancelRun()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium text-white cursor-pointer disabled:opacity-50"
              style={{ backgroundColor: 'var(--status-danger)' }}
            >
              <Square className="w-3 h-3 fill-current" />
              {cancelling ? t.aiModal.cancelling : t.aiModal.stopRun}
            </button>
          ) : tab === 'project' || tab === 'history' ? null : result ? (
            <>
              <button
                type="button"
                onClick={() => void runAgent()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs border bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {t.aiModal.regenerate}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleApply()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Check className="w-3.5 h-3.5" />
                {tab === 'edit' ? t.aiModal.applyEdit : t.aiModal.createGenerated}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={!instruction.trim() || (tab === 'edit' && !activeRelPath)}
              onClick={() => void runAgent()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              {t.aiModal.runButton}
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
