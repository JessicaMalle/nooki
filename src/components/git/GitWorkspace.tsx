import { CommitIdentity } from './FirstProject';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  CloudDownload,
  Copy,
  Eye,
  FileDiff,
  FileMinus2,
  FilePlus2,
  FileQuestion,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequestArrow,
  Globe,
  History,
  ListOrdered,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Undo2,
  XCircle,
} from 'lucide-react';
import { BisectBanner, BisectStartModal } from '@/components/git/BisectPanel';
import { BranchesModal } from '@/components/git/BranchesModal';
import { DiffViewer } from '@/components/git/DiffViewer';
import { HistoryOrganizerModal } from '@/components/git/HistoryOrganizerModal';
import { ProjectConflictModal } from '@/components/git/ProjectConflictModal';
import { RemotesModal } from '@/components/git/RemotesModal';
import { StashModal } from '@/components/git/StashModal';
import { Modal } from '@/components/ui/Modal';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { useContextMenu } from '@/context/ContextMenuContext';
import { useModules } from '@/context/ModulesContext';
import { writeClipboardText } from '@/lib/clipboard';
import { api } from '@/lib/tauri';
import type {
  AiCommitPlanResponse,
  BisectState,
  BisectVerdict,
  BranchInfo,
  ChangedFile,
  CommitInfo,
  DocHealthReport,
  GitOpOutcome,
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

function formatGitFileStatus(code: string, bridgeMode: boolean): string {
  if (!bridgeMode) return code;
  switch (code) {
    case '??':
      return 'Nouveau (??)';
    case 'A':
      return 'Ajouté (A)';
    case 'M':
      return 'Modifié (M)';
    case 'D':
      return 'Supprimé (D)';
    case 'R':
      return 'Renommé (R)';
    default:
      return code;
  }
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
  const { openContextMenu } = useContextMenu();
  const bridgeMode = config.ui_bridge_mode ?? true;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [status, setStatus] = useState<RepoStatus | null>(null);
  const [history, setHistory] = useState<CommitInfo[]>([]);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [historyBranch, setHistoryBranch] = useState<string | null>(null);
  const [bisectState, setBisectState] = useState<BisectState | null>(null);
  const [docHealth, setDocHealth] = useState<DocHealthReport | null>(null);
  const [tab, setTab] = useState<'changes' | 'history'>('changes');

  const [selectedFile, setSelectedFile] = useState<ChangedFile | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<CommitInfo | null>(null);
  const [diffText, setDiffText] = useState('');
  const [diffLoading, setDiffLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const [identityOpen,setIdentityOpen]=useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualMsg, setManualMsg] = useState('');
  const [manualFiles, setManualFiles] = useState<Set<string>>(new Set());
  const [remotesOpen, setRemotesOpen] = useState(false);
  const [branchesOpen, setBranchesOpen] = useState(false);
  const [stashOpen, setStashOpen] = useState(false);
  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [bisectStartOpen, setBisectStartOpen] = useState(false);
  const [bisectInitialGood, setBisectInitialGood] = useState<string | null>(null);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [rewordTarget, setRewordTarget] = useState<CommitInfo | null>(null);
  const [rewordMsg, setRewordMsg] = useState('');
  const [forcePushOpen, setForcePushOpen] = useState(false);
  const [advancedBusy, setAdvancedBusy] = useState(false);
  const [previewPlan, setPreviewPlan] = useState<AiCommitPlanResponse | null>(null);
  const [pushResult, setPushResult] = useState<MultiPushResult | null>(null);

  const refreshAll = useCallback(
    async (branchOverride?: string | null) => {
      const targetBranch = branchOverride !== undefined ? branchOverride : historyBranch;
      setRefreshing(true);
      try {
        const [st, hist, branchList] = await Promise.all([
          api.getGitRepoStatus(space.id),
          api.getGitCommitHistory(space.id, 60, null, targetBranch),
          api.gitListBranches(space.id).catch(() => [] as BranchInfo[]),
        ]);
        setStatus(st);
        setHistory(hist);
        setBranches(branchList);
        setManualFiles(new Set(st.files.map((f) => f.path)));
        if (st.operation_state === 'bisect') {
          api
            .gitBisectState(space.id)
            .then((bs) => setBisectState(bs))
            .catch(() => setBisectState(null));
        } else {
          setBisectState(null);
        }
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
    },
    [space.id, modules.docs, onToast, historyBranch]
  );

  useEffect(() => {
    setSelectedFile(null);
    setSelectedCommit(null);
    setHistoryBranch(null);
    setDiffText('');
    setPushResult(null);
    setManualOpen(false);
    void refreshAll(null);
  }, [space.id, refreshSignal]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const behindCount =
    targetRemotes.length > 0 ? Math.max(...targetRemotes.map((r) => r.behind)) : 0;
  const isDiverged = aheadCount > 0 && behindCount > 0;
  const isViewingOtherBranch = Boolean(historyBranch && historyBranch !== status?.branch);

  const handleOpOutcome = useCallback(
    async (outcome: GitOpOutcome) => {
      onToast(outcome.message);
      await refreshAll();
      if (outcome.status === 'conflict') {
        setConflictsOpen(true);
      }
    },
    [onToast, refreshAll]
  );

  const handleAiCommit = async (forcePreview = false) => {
    onPatchOp(space.id, { committing: true, badge: undefined });
    try {
      if (forcePreview || config.ai.preview_before_commit) {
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
      if(String(e).includes('identité Git'))setIdentityOpen(true);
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
      return true;
    } catch (e) {
      onPatchOp(space.id, { badge: 'error' });
      if(String(e).includes('identité Git'))setIdentityOpen(true);
      onToast(String(e));
    } finally {
      onPatchOp(space.id, { committing: false });
    }
  };

  const handleManualCommit = async () => {
    const files = Array.from(manualFiles);
    if (!manualMsg.trim() || files.length === 0) return;
    if(!await executePlanned([{ message: manualMsg.trim(), files }]))return;
    setManualMsg('');
    setManualOpen(false);
  };

  const handlePush = async (forceWithLease = false) => {
    onPatchOp(space.id, { pushing: true, badge: undefined });
    try {
      const res = await api.gitPushProject(pushTarget, false, space.id, null, forceWithLease);
      setPushResult(res);
      const allOk = res.results.every((r) => r.ok);
      onPatchOp(space.id, { badge: allOk ? 'done' : 'error' });
      onToast(
        allOk
          ? `${forceWithLease ? 'Force push sécurisé' : 'Push'} réussi sur ${res.results.length} remote(s)`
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

  const handleRewordSubmit = async () => {
    if (!rewordTarget || !rewordMsg.trim()) return;
    setAdvancedBusy(true);
    try {
      const outcome = await api.gitRewordCommit(rewordTarget.hash, rewordMsg.trim(), space.id);
      setRewordTarget(null);
      setRewordMsg('');
      await handleOpOutcome(outcome);
    } catch (e) {
      onToast(String(e));
    } finally {
      setAdvancedBusy(false);
    }
  };

  const handleCherryPick = async (commit: CommitInfo) => {
    setAdvancedBusy(true);
    try {
      const outcome = await api.gitCherryPick(commit.hash, space.id);
      await handleOpOutcome(outcome);
    } catch (e) {
      onToast(String(e));
    } finally {
      setAdvancedBusy(false);
    }
  };

  const handleRevert = async (commit: CommitInfo) => {
    setAdvancedBusy(true);
    try {
      const outcome = await api.gitRevertCommit(commit.hash, space.id);
      await handleOpOutcome(outcome);
    } catch (e) {
      onToast(String(e));
    } finally {
      setAdvancedBusy(false);
    }
  };

  const handleResetSoftHead = async () => {
    setAdvancedBusy(true);
    try {
      const msg = await api.gitResetSoft('HEAD~1', space.id);
      onToast(msg);
      setSelectedCommit(null);
      setTab('changes');
      await refreshAll();
    } catch (e) {
      onToast(String(e));
    } finally {
      setAdvancedBusy(false);
    }
  };

  const handleContinueOperation = async () => {
    setAdvancedBusy(true);
    try {
      const outcome = await api.gitContinueOperation(space.id);
      await handleOpOutcome(outcome);
    } catch (e) {
      onToast(String(e));
    } finally {
      setAdvancedBusy(false);
    }
  };

  const handleAbortOperation = async () => {
    setAdvancedBusy(true);
    try {
      const msg = await api.gitAbortOperation(space.id);
      onToast(msg);
      await refreshAll();
    } catch (e) {
      onToast(String(e));
    } finally {
      setAdvancedBusy(false);
    }
  };

  const handleBisectMark = async (verdict: BisectVerdict) => {
    setAdvancedBusy(true);
    try {
      const st = await api.gitBisectMark(verdict, space.id);
      setBisectState(st);
      if (st.culprit) {
        onToast(`Commit coupable trouvé : ${st.culprit.short_hash}`);
      }
      await refreshAll();
    } catch (e) {
      onToast(String(e));
    } finally {
      setAdvancedBusy(false);
    }
  };

  const handleBisectReset = async () => {
    setAdvancedBusy(true);
    try {
      const msg = await api.gitBisectReset(space.id);
      setBisectState(null);
      onToast(msg);
      await refreshAll();
    } catch (e) {
      onToast(String(e));
    } finally {
      setAdvancedBusy(false);
    }
  };

  const handleSwitchHistoryBranch = async (branchName: string | null) => {
    setHistoryBranch(branchName);
    setSelectedCommit(null);
    await refreshAll(branchName);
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

  const openFileContextMenu = (e: React.MouseEvent, file: ChangedFile) => {
    const absPath = `${space.path.replace(/\/+$/, '')}/${file.path}`;
    const isIncluded = manualFiles.has(file.path);
    const items: ContextMenuItem[] = [
      { type: 'label', label: file.path },
      {
        type: 'item',
        id: 'view-diff',
        label: 'Voir le diff',
        icon: <Eye className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
        onSelect: () => {
          setTab('changes');
          setSelectedFile(file);
        },
      },
      {
        type: 'item',
        id: 'toggle-manual-file',
        label: manualOpen
          ? isIncluded
            ? 'Exclure du commit manuel'
            : 'Inclure dans le commit manuel'
          : 'Committer ce fichier manuellement…',
        icon: <PenLine className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => {
          if (!manualOpen) {
            setManualOpen(true);
            setManualFiles(new Set([file.path]));
          } else {
            setManualFiles((prev) => {
              const next = new Set(prev);
              if (next.has(file.path)) next.delete(file.path);
              else next.add(file.path);
              return next;
            });
          }
        },
      },
      { type: 'separator' },
      {
        type: 'item',
        id: 'copy-rel-path',
        label: 'Copier le chemin relatif',
        icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => {
          void writeClipboardText(file.path)
            .then(() => onToast('Chemin relatif copié'))
            .catch(() => {});
        },
      },
      {
        type: 'item',
        id: 'copy-abs-path',
        label: 'Copier le chemin absolu',
        icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => {
          void writeClipboardText(absPath)
            .then(() => onToast('Chemin absolu copié'))
            .catch(() => {});
        },
      },
      {
        type: 'item',
        id: 'reveal-finder',
        label: 'Ouvrir dans le Finder',
        icon: <FolderOpen className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
        disabled: file.status === 'D',
        onSelect: () => {
          void api.revealInFileManager(absPath).catch((err) => onToast(String(err)));
        },
      },
    ];
    openContextMenu(e, items, { ariaLabel: `Actions Git pour ${file.path}` });
  };

  const openCommitContextMenu = (e: React.MouseEvent, commit: CommitInfo, isHead: boolean) => {
    const items: ContextMenuItem[] = [
      { type: 'label', label: `${commit.short_hash} · ${commit.message}` },
      {
        type: 'item',
        id: 'view-commit-diff',
        label: 'Voir le diff du commit',
        icon: <Eye className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
        onSelect: () => setSelectedCommit(commit),
      },
      { type: 'separator' },
      {
        type: 'item',
        id: 'copy-short-hash',
        label: `Copier le hash court (${commit.short_hash})`,
        icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => {
          void writeClipboardText(commit.short_hash)
            .then(() => onToast('Hash court copié'))
            .catch(() => {});
        },
      },
      {
        type: 'item',
        id: 'copy-full-hash',
        label: 'Copier le hash complet',
        icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => {
          void writeClipboardText(commit.hash)
            .then(() => onToast('Hash complet copié'))
            .catch(() => {});
        },
      },
      {
        type: 'item',
        id: 'copy-msg',
        label: 'Copier le message',
        icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => {
          void writeClipboardText(commit.message)
            .then(() => onToast('Message copié'))
            .catch(() => {});
        },
      },
      { type: 'separator' },
      ...(!isViewingOtherBranch
        ? [
            {
              type: 'item' as const,
              id: 'reword',
              label: 'Modifier le message (Reword)…',
              icon: <PenLine className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              disabled: advancedBusy,
              onSelect: () => {
                setRewordTarget(commit);
                setRewordMsg(commit.message);
              },
            },
          ]
        : []),
      {
        type: 'item',
        id: 'cherry-pick',
        label: 'Cherry-pick sur la branche courante',
        icon: <GitCommitHorizontal className="w-3.5 h-3.5" aria-hidden="true" />,
        disabled: advancedBusy,
        onSelect: () => void handleCherryPick(commit),
      },
      {
        type: 'item',
        id: 'revert',
        label: 'Revert ce commit',
        icon: <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />,
        tone: 'warning',
        disabled: advancedBusy,
        onSelect: () => void handleRevert(commit),
      },
      ...(isHead && !isViewingOtherBranch
        ? [
            {
              type: 'item' as const,
              id: 'reset-soft-head',
              label: 'Annuler ce dernier commit (Reset soft)',
              icon: <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />,
              tone: 'warning' as const,
              disabled: advancedBusy,
              onSelect: () => void handleResetSoftHead(),
            },
          ]
        : []),
      ...(!isViewingOtherBranch && history.length >= 2
        ? [
            { type: 'separator' as const },
            {
              type: 'item' as const,
              id: 'bisect-good',
              label: 'Démarrer Git Bisect (marquer comme bon)',
              icon: <Bug className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => {
                setBisectInitialGood(commit.hash);
                setBisectStartOpen(true);
              },
            },
          ]
        : []),
    ];
    openContextMenu(e, items, { ariaLabel: `Actions pour le commit ${commit.short_hash}` });
  };

  const openGitToolbarContextMenu = (e: React.MouseEvent) => {
    const items: ContextMenuItem[] = [
      {
        type: 'item',
        id: 'refresh-git',
        label: 'Actualiser le statut Git',
        icon: <RefreshCw className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
        onSelect: () => void refreshAll(),
      },
      {
        type: 'item',
        id: 'fetch-git',
        label: 'Fetch tous les remotes',
        icon: <CloudDownload className="w-3.5 h-3.5" aria-hidden="true" />,
        disabled: opState.fetching,
        onSelect: () => void handleFetch(),
      },
      { type: 'separator' },
      {
        type: 'item',
        id: 'manage-branches',
        label: 'Gérer les branches…',
        icon: <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => setBranchesOpen(true),
      },
      {
        type: 'item',
        id: 'manage-stashes',
        label: 'Gérer les stashes…',
        icon: <Archive className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => setStashOpen(true),
      },
      {
        type: 'item',
        id: 'manage-remotes',
        label: 'Configurer les remotes…',
        icon: <Globe className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => setRemotesOpen(true),
      },
      {
        type: 'item',
        id: 'organize-history',
        label: "Organiser l'historique…",
        icon: <ListOrdered className="w-3.5 h-3.5" aria-hidden="true" />,
        disabled: isViewingOtherBranch || history.length === 0,
        onSelect: () => setOrganizerOpen(true),
      },
    ];
    openContextMenu(e, items, { ariaLabel: 'Actions du dépôt Git' });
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
                    ? bridgeMode
                      ? `${aheadCount} commit${aheadCount > 1 ? 's' : ''} prêt${aheadCount > 1 ? 's' : ''} à publier (Push)`
                      : `${aheadCount} commit${aheadCount > 1 ? 's' : ''} prêt${aheadCount > 1 ? 's' : ''} à pousser`
                    : bridgeMode
                      ? 'À jour · Arbre de travail propre'
                      : 'Arbre de travail propre et synchronisé'
                  : `${filesCount} fichier(s) modifié(s)`}
              </div>
              <div className="text-xs text-[var(--text-muted)] mt-0.5">
                Branche <code className="font-mono text-[var(--accent)]">{status?.branch ?? 'main'}</code>
                {remotes.length > 0 && ` · ${remotes.length} remote${remotes.length > 1 ? 's' : ''}`}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setBranchesOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <GitBranch className="w-3.5 h-3.5 text-[var(--accent)]" />
              Branches ({branches.length || 1})
            </button>
            {aheadCount > 0 && remotes.length > 0 && (
              <button
                type="button"
                disabled={opState.pushing}
                onClick={() => (isDiverged ? setForcePushOpen(true) : void handlePush(false))}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white shrink-0 shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
                style={{
                  backgroundColor: isDiverged ? 'var(--status-warning)' : 'var(--accent-strong)',
                }}
              >
                {opState.pushing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowUpFromLine className="w-3.5 h-3.5" />
                )}
                {isDiverged ? `Force Push (${aheadCount})` : `Push (${aheadCount})`}
              </button>
            )}
          </div>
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
    <div className="relative flex-1 flex min-w-0 min-h-0 overflow-hidden">
      {/* Left Git Operations Sidebar (adapts via @container project-pane & collapsible) */}
      {sidebarOpen && (
        <aside
          className="nooki-git-sidebar shrink-0 h-full border-r flex flex-col overflow-hidden"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
        {/* Slim h-11 (44px) Branch & Sync Toolbar — aligned horizontally with DiffViewer */}
        <div
          className="h-11 px-3 border-b flex items-center justify-between gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => setBranchesOpen(true)}
              title="Créer, basculer ou supprimer des branches"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold truncate hover:brightness-95 transition-all cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
                borderColor: 'color-mix(in srgb, var(--accent) 30%, transparent)',
              }}
            >
              <GitBranch className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {status?.detached_head ? 'HEAD détaché' : (status?.branch ?? 'main')}
              </span>
              {branches.length > 1 && (
                <span className="text-[10px] opacity-75">({branches.length})</span>
              )}
              <ChevronDown className="w-3 h-3 shrink-0 opacity-80" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setRemotesOpen(true)}
              title="Configurer les remotes GitNook / GitHub"
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shrink-0"
            >
              <Globe className="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
              <span>{remotes.length}</span>
            </button>

            <button
              type="button"
              onClick={() => setStashOpen(true)}
              title="Stash (mettre des modifications de côté)"
              className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shrink-0"
            >
              <Archive className="w-3 h-3 text-[var(--text-muted)]" aria-hidden="true" />
              {(status?.stash_count ?? 0) > 0 && (
                <span className="font-mono text-[10px] font-semibold text-[var(--accent)]">
                  {status?.stash_count}
                </span>
              )}
            </button>
          </div>

          <div
            role="toolbar"
            aria-label="Actions synchronisation Git"
            onContextMenu={openGitToolbarContextMenu}
            className="flex items-center gap-0.5 shrink-0"
          >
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
              title={
                bridgeMode
                  ? 'Pull — Récupérer et intégrer les dernières mises à jour distantes'
                  : 'Pull'
              }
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
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              title="Masquer le panneau latéral Git pour agrandir le diff"
              aria-label="Masquer le panneau latéral Git"
              className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <PanelLeftClose className="w-3.5 h-3.5" aria-hidden="true" />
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
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={opState.committing}
                  onClick={() => void handleAiCommit(false)}
                  title="Générer automatiquement des commits structurés par l'IA"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 h-9 px-2.5 rounded-xl text-xs font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer min-w-0"
                  style={{ background: 'var(--brand-gradient)' }}
                >
                  {opState.committing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">Commit IA ({filesCount})</span>
                </button>
                {!config.ai.preview_before_commit && (
                  <button
                    type="button"
                    disabled={opState.committing}
                    onClick={() => void handleAiCommit(true)}
                    title="Prévisualiser le découpage des commits IA avant d'enregistrer"
                    aria-label="Prévisualiser le plan Commit IA"
                    className="h-9 px-2 rounded-xl border inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shrink-0"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setManualOpen((v) => !v)}
                  title="Choisir les fichiers et rédiger un message de commit manuellement"
                  aria-pressed={manualOpen}
                  className={`h-9 px-2.5 rounded-xl border inline-flex items-center gap-1 text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                    manualOpen
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                  style={{ borderColor: manualOpen ? 'var(--accent)' : 'var(--border-subtle)' }}
                >
                  <PenLine className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Manuel</span>
                </button>
              </div>
              {bridgeMode && !manualOpen && (
                <p className="text-[10.5px] text-[var(--text-muted)] leading-snug px-0.5">
                  Un <strong>commit</strong> sauvegarde un point d&apos;étape local. Utilise{' '}
                  <strong>Manuel</strong> ou l&apos;aperçu pour garder la main.
                </p>
              )}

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
              {isDiverged ? (
                <button
                  type="button"
                  disabled={opState.pushing}
                  onClick={() => setForcePushOpen(true)}
                  className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl text-xs font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer"
                  style={{ backgroundColor: 'var(--status-warning)' }}
                >
                  {opState.pushing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  Force Push sécurisé (↑{aheadCount} ↓{behindCount})
                </button>
              ) : (
                <button
                  type="button"
                  disabled={opState.pushing}
                  onClick={() => void handlePush(false)}
                  className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 rounded-xl text-xs font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-strong)' }}
                >
                  {opState.pushing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ArrowUpFromLine className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {bridgeMode
                    ? `Push · Publier (${aheadCount})`
                    : `Push ${aheadCount} commit${aheadCount > 1 ? 's' : ''}`}
                </button>
              )}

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
                <span>
                  {bridgeMode
                    ? `${driftedPages.length} page(s) doc à actualiser (drift)`
                    : `${driftedPages.length} page(s) doc en drift`}
                </span>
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

        {/* Compact History Utility Bar (only visible on History tab) */}
        {tab === 'history' && (
          <div
            className="px-2.5 py-1.5 border-b flex items-center justify-between gap-1.5 shrink-0"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            {branches.length > 1 ? (
              <select
                aria-label="Branche affichée dans l'historique"
                value={historyBranch ?? status?.branch ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  void handleSwitchHistoryBranch(val === status?.branch ? null : val);
                }}
                className="flex-1 min-w-0 h-7 px-2 rounded-lg border text-[11px] bg-[var(--bg-surface)] text-[var(--text-primary)] outline-none truncate"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                    {b.is_current ? ' (actuelle)' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)] px-1 truncate">
                Actions historique
              </span>
            )}

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={isViewingOtherBranch || history.length === 0}
                onClick={() => setOrganizerOpen(true)}
                title="Réordonner, renommer, fusionner (squash) ou supprimer des commits"
                className="h-7 px-2 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 bg-[var(--bg-surface)] hover:bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <ListOrdered className="w-3 h-3 text-[var(--accent)]" />
                Organiser
              </button>
              <button
                type="button"
                disabled={isViewingOtherBranch || history.length < 2}
                onClick={() => {
                  setBisectInitialGood(null);
                  setBisectStartOpen(true);
                }}
                title="Trouver le commit qui a introduit un bug (Git Bisect)"
                className="h-7 px-2 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 bg-[var(--bg-surface)] hover:bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Bug className="w-3 h-3 text-[var(--accent)]" />
                Bisect
              </button>
            </div>
          </div>
        )}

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
                    onContextMenu={(e) => openFileContextMenu(e, f)}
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
            history.map((c, idx) => {
              const active = selectedCommit?.hash === c.hash;
              return (
                <button
                  key={c.hash}
                  type="button"
                  onClick={() => setSelectedCommit(c)}
                  onContextMenu={(e) => openCommitContextMenu(e, c, idx === 0)}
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
      )}

      {!sidebarOpen && (
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          title="Réafficher le panneau latéral Git"
          aria-label="Réafficher le panneau latéral Git"
          className="absolute left-2.5 top-2 z-20 w-7 h-7 rounded-lg border flex items-center justify-center bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--accent)] shadow-sm cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <PanelLeftOpen className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}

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
              ? `${formatGitFileStatus(selectedFile.status, bridgeMode)}${selectedFile.additions || selectedFile.deletions ? ` · +${selectedFile.additions} -${selectedFile.deletions}` : ''}`
              : undefined
            : selectedCommit?.short_hash
        }
        diffText={diffText}
        loading={diffLoading}
        emptyContent={emptyOverview}
        topBanner={
          status?.operation_state === 'bisect' && bisectState?.active ? (
            <BisectBanner
              state={bisectState}
              busy={advancedBusy}
              onMark={(v) => void handleBisectMark(v)}
              onReset={() => void handleBisectReset()}
              onInspectCommit={(c) => {
                setTab('history');
                setSelectedCommit(c);
              }}
            />
          ) : status &&
            status.operation_state !== 'none' &&
            status.operation_state !== 'bisect' ? (
            <div
              className="px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0"
              style={{
                backgroundColor: 'rgba(217, 119, 6, 0.1)',
                borderColor: 'rgba(217, 119, 6, 0.32)',
              }}
            >
              <div className="flex items-center gap-2 text-xs">
                <AlertTriangle className="w-4 h-4 text-[var(--status-warning)] shrink-0" />
                <span className="font-semibold text-[var(--status-warning)]">
                  {status.operation_state === 'rebase'
                    ? 'Réorganisation en pause'
                    : status.operation_state === 'cherry_pick'
                      ? 'Cherry-pick en pause'
                      : status.operation_state === 'revert'
                        ? 'Revert en pause'
                        : 'Fusion en pause'}
                </span>
                {status.conflicted_files.length > 0 && (
                  <span className="text-[var(--text-secondary)]">
                    · {status.conflicted_files.length} fichier(s) en conflit
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {status.conflicted_files.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConflictsOpen(true)}
                    className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--status-warning)' }}
                  >
                    Résoudre les conflits
                  </button>
                )}
                <button
                  type="button"
                  disabled={advancedBusy || status.conflicted_files.length > 0}
                  onClick={() => void handleContinueOperation()}
                  className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-white inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-strong)' }}
                >
                  <Play className="w-3 h-3" />
                  Continuer
                </button>
                <button
                  type="button"
                  disabled={advancedBusy}
                  onClick={() => void handleAbortOperation()}
                  className="h-7 px-2.5 rounded-lg border text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--status-danger)] bg-[var(--bg-surface)] inline-flex items-center gap-1 cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <XCircle className="w-3 h-3" />
                  Abandonner
                </button>
              </div>
            </div>
          ) : null
        }
        actionBar={
          tab === 'history' && selectedCommit ? (
            <div
              className="px-4 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <span className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                {selectedCommit.author} · {selectedCommit.date_relative}
                {selectedCommit.is_pushed ? ' · poussé' : ' · local'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {isViewingOtherBranch ? (
                  <button
                    type="button"
                    disabled={advancedBusy}
                    onClick={() => void handleCherryPick(selectedCommit)}
                    className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                    style={{ backgroundColor: 'var(--accent-strong)' }}
                  >
                    <GitPullRequestArrow className="w-3 h-3" />
                    Cherry-pick sur {status?.branch ?? 'main'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={advancedBusy}
                      onClick={() => {
                        setRewordTarget(selectedCommit);
                        setRewordMsg(selectedCommit.message);
                      }}
                      title="Renommer le message de ce commit"
                      className="h-7 px-2.5 rounded-lg border text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-canvas)] text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <PenLine className="w-3 h-3 text-[var(--accent)]" />
                      Renommer
                    </button>
                    <button
                      type="button"
                      disabled={advancedBusy}
                      onClick={() => void handleRevert(selectedCommit)}
                      title="Créer un commit d'annulation sûr (git revert)"
                      className="h-7 px-2.5 rounded-lg border text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <RotateCcw className="w-3 h-3" />
                      Revert
                    </button>
                    {selectedCommit.hash === history[0]?.hash && history.length > 1 && (
                      <button
                        type="button"
                        disabled={advancedBusy}
                        onClick={() => void handleResetSoftHead()}
                        title="Annuler ce dernier commit en gardant les fichiers modifiés (reset --soft HEAD~1)"
                        className="h-7 px-2.5 rounded-lg border text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <Undo2 className="w-3 h-3" />
                        Défaire (soft)
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={advancedBusy || history.length < 2}
                      onClick={() => {
                        setBisectInitialGood(selectedCommit.hash);
                        setBisectStartOpen(true);
                      }}
                      title="Lancer un bisect en marquant ce commit comme « Bon »"
                      className="h-7 px-2.5 rounded-lg border text-[11px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Bug className="w-3 h-3" />
                      Bisect ici
                    </button>
                  </>
                )}
              </div>
            </div>
          ) : null
        }
      />

      <RemotesModal
        open={remotesOpen}
        spaceId={space.id}
        repoName={space.name}
        remotes={remotes}
        hasGitNookConfigured={Boolean(config.gitnook.url.trim() && (config.stored_secrets?.gitnook || config.gitnook.token.trim()))}
        onClose={() => setRemotesOpen(false)}
        onChanged={() => void refreshAll()}
      />

      <BranchesModal
        open={branchesOpen}
        spaceId={space.id}
        onClose={() => setBranchesOpen(false)}
        onChanged={(msg) => {
          onToast(msg);
          setHistoryBranch(null);
          void refreshAll(null);
        }}
        onInspectBranchHistory={(branchName) => {
          setTab('history');
          void handleSwitchHistoryBranch(branchName);
        }}
      />

      <StashModal
        open={stashOpen}
        spaceId={space.id}
        hasLocalChanges={filesCount > 0}
        onClose={() => setStashOpen(false)}
        onChanged={(msg, outcome) => {
          if (outcome) {
            void handleOpOutcome(outcome);
          } else {
            onToast(msg);
            void refreshAll();
          }
        }}
      />

      <HistoryOrganizerModal
        open={organizerOpen}
        spaceId={space.id}
        commits={history}
        hasDirtyWorktree={filesCount > 0}
        onClose={() => setOrganizerOpen(false)}
        onApplied={(outcome, rewrotePushed) => {
          void handleOpOutcome(outcome);
          if (outcome.status === 'ok' && rewrotePushed) {
            onToast('Historique réécrit : utilise « Force Push sécurisé » pour synchroniser.');
          }
        }}
      />

      <BisectStartModal
        open={bisectStartOpen}
        spaceId={space.id}
        commits={history}
        initialGoodHash={bisectInitialGood}
        onClose={() => setBisectStartOpen(false)}
        onStarted={(st) => {
          setBisectState(st);
          onToast('Bisect démarré : teste le commit actuel puis clique Bon ou Mauvais.');
          void refreshAll();
        }}
      />

      <ProjectConflictModal
        open={conflictsOpen}
        spaceId={space.id}
        onClose={() => setConflictsOpen(false)}
        onResolved={(outcome) => {
          if (outcome) {
            onToast(outcome.message);
          }
          void refreshAll();
        }}
      />

      {identityOpen&&<Modal open onClose={()=>setIdentityOpen(false)} title="Identité Git du premier commit"><div className="p-5"><CommitIdentity onSaved={()=>{setIdentityOpen(false);onToast('Identité enregistrée. Relance le commit.')}}/></div></Modal>}
      {/* Reword Commit Modal */}
      <Modal
        open={Boolean(rewordTarget)}
        onClose={() => setRewordTarget(null)}
        title={`Renommer le commit ${rewordTarget?.short_hash ?? ''}`}
        maxWidth="max-w-md"
      >
        {rewordTarget && (
          <div className="p-5 flex flex-col gap-4">
            {rewordTarget.is_pushed && (
              <div
                className="rounded-xl border px-3 py-2 text-xs flex items-start gap-2"
                style={{
                  backgroundColor: 'rgba(217, 119, 6, 0.08)',
                  borderColor: 'rgba(217, 119, 6, 0.35)',
                  color: 'var(--status-warning)',
                }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Ce commit est déjà poussé sur le remote. Le renommer nécessitera un{' '}
                  <strong>Force Push sécurisé (--force-with-lease)</strong>.
                </span>
              </div>
            )}
            <textarea
              rows={3}
              value={rewordMsg}
              onChange={(e) => setRewordMsg(e.target.value)}
              placeholder="Nouveau message du commit…"
              className="w-full px-3 py-2 rounded-xl border text-xs bg-[var(--bg-surface)] outline-none resize-y"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRewordTarget(null)}
                className="px-4 py-2 rounded-xl border text-xs cursor-pointer hover:bg-[var(--bg-elevated)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={advancedBusy || !rewordMsg.trim()}
                onClick={() => void handleRewordSubmit()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {advancedBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Renommer
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Safe Force Push (--force-with-lease) Confirmation Modal */}
      <Modal
        open={forcePushOpen}
        onClose={() => setForcePushOpen(false)}
        title="Confirmer le Force Push sécurisé"
        maxWidth="max-w-md"
      >
        <div className="p-5 flex flex-col gap-4 text-xs">
          <div
            className="rounded-xl border p-3 flex items-start gap-2.5"
            style={{
              backgroundColor: 'rgba(217, 119, 6, 0.08)',
              borderColor: 'rgba(217, 119, 6, 0.35)',
              color: 'var(--status-warning)',
            }}
          >
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Ta branche locale a divergé du remote (↑{aheadCount} ↓{behindCount}), généralement
              après un renommage ou une réorganisation de commits déjà poussés.
            </span>
          </div>
          <p className="text-[var(--text-secondary)]">
            L&apos;option <code className="font-mono">--force-with-lease</code> met à jour le remote
            en toute sécurité et refuse d&apos;écraser si quelqu&apos;un d&apos;autre a poussé entre-temps.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setForcePushOpen(false)}
              className="px-4 py-2 rounded-xl border text-xs cursor-pointer hover:bg-[var(--bg-elevated)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={opState.pushing}
              onClick={() => {
                setForcePushOpen(false);
                void handlePush(true);
              }}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-45"
              style={{ backgroundColor: 'var(--status-warning)' }}
            >
              Pousser avec --force-with-lease
            </button>
          </div>
        </div>
      </Modal>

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
