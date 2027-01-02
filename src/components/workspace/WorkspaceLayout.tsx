import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import { Check, PanelLeftClose, PanelLeftOpen, Pencil, RefreshCw, Sparkles } from 'lucide-react';
import { MarkdownReader } from '@/components/editor/MarkdownReader';
import { PageHeader } from '@/components/editor/PageHeader';
import { CommitSyncModal } from '@/components/git/CommitSyncModal';
import { ConflictResolutionModal } from '@/components/git/ConflictResolutionModal';
import { RunDrawer, type DrawerTab } from '@/components/harness/RunDrawer';
import { InitDocNookModal } from '@/components/modals/InitDocNookModal';
import { NewPageModal } from '@/components/modals/NewPageModal';
import { Sidebar } from '@/components/workspace/Sidebar';
import { NookiIcon } from '@/context/AppIconContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type {
  DocHealthReport,
  DocPageContent,
  DocPageMeta,
  DocTreeNode,
  GitConflictFile,
  PageDriftInfo,
  RepoSummary,
  RepoWorkspaceData,
} from '@/types';

const NotionEditor = lazy(() =>
  import('@/components/editor/NotionEditor').then((module) => ({
    default: module.NotionEditor,
  }))
);

interface WorkspaceLayoutProps {
  repos: RepoSummary[];
  activeRepoId: string;
  initialRelPath: string | null;
  embeddedInNooki?: boolean;
  onSwitchRepo: (repoId: string) => void;
  onAddLocalRepo: () => void;
  onOpenScanModal: () => void;
  onRemoveRepo: (repoId: string) => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onReposChanged: () => void;
  onActiveRepoSummaryUpdated: (summary: RepoSummary) => void;
}

interface PendingPageSave {
  repoId: string;
  relPath: string;
  body: string;
  frontmatter: DocPageMeta | null;
  isRoot: boolean;
  version: number;
}

function saveKey(repoId: string, relPath: string): string {
  return JSON.stringify([repoId, relPath]);
}

function findFirstPage(data: RepoWorkspaceData): string | null {
  const walk = (nodes: DocTreeNode[]): string | null => {
    for (const n of nodes) {
      if (n.rel_path) return n.rel_path;
      const child = walk(n.children);
      if (child) return child;
    }
    return null;
  };
  return walk(data.sections) ?? data.root_files[0]?.rel_path ?? null;
}

function collectDirs(nodes: DocTreeNode[]): Array<{ path: string; label: string }> {
  const out: Array<{ path: string; label: string }> = [];
  const walk = (list: DocTreeNode[], prefix = '') => {
    for (const n of list) {
      if (n.dir_path) {
        out.push({ path: n.dir_path, label: `${prefix}${n.title}` });
      }
      if (n.children.length > 0) {
        walk(n.children, `${prefix}  `);
      }
    }
  };
  walk(nodes);
  return out;
}

export function WorkspaceLayout({
  repos,
  activeRepoId,
  initialRelPath,
  embeddedInNooki = false,
  onSwitchRepo,
  onAddLocalRepo,
  onOpenScanModal,
  onRemoveRepo,
  onOpenSearch,
  onOpenSettings,
  onReposChanged,
  onActiveRepoSummaryUpdated,
}: WorkspaceLayoutProps) {
  const { t } = useI18n();
  const [workspace, setWorkspace] = useState<RepoWorkspaceData | null>(null);
  const [activeRelPath, setActiveRelPath] = useState<string | null>(initialRelPath);
  const [page, setPage] = useState<DocPageContent | null>(null);
  const [body, setBody] = useState('');
  const [meta, setMeta] = useState<DocPageMeta | null>(null);
  const [pageVersion, setPageVersion] = useState(0);
  // Read-first by default; user clicks "Modifier" when they want to edit
  const [isEditing, setIsEditing] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [gitModalOpen, setGitModalOpen] = useState(false);
  const [gitInitialMessage, setGitInitialMessage] = useState<string | null>(null);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiInitialInstruction, setAiInitialInstruction] = useState<string | null>(null);
  const [aiInitialTab, setAiInitialTab] = useState<DrawerTab | null>(null);
  const [docHealth, setDocHealth] = useState<DocHealthReport | null>(null);
  const [initModalOpen, setInitModalOpen] = useState(false);
  const [newPageDir, setNewPageDir] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<GitConflictFile[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const saveTimersRef = useRef<Map<string, number>>(new Map());
  const pendingSavesRef = useRef<Map<string, PendingPageSave>>(new Map());
  const editVersionsRef = useRef<Map<string, number>>(new Map());
  const dirtyTargetsRef = useRef<Set<string>>(new Set());
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(true);
  const activeRepoIdRef = useRef(activeRepoId);
  const activeRelPathRef = useRef(activeRelPath);
  const pageRef = useRef(page);
  const bodyRef = useRef(body);
  const metaRef = useRef(meta);
  const onReposChangedRef = useRef(onReposChanged);
  const onActiveRepoSummaryUpdatedRef = useRef(onActiveRepoSummaryUpdated);

  pageRef.current = page;
  bodyRef.current = body;
  metaRef.current = meta;
  const pageRequestRef = useRef(0);
  const workspaceRequestRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  activeRepoIdRef.current = activeRepoId;
  activeRelPathRef.current = activeRelPath;
  onReposChangedRef.current = onReposChanged;
  onActiveRepoSummaryUpdatedRef.current = onActiveRepoSummaryUpdated;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const loadWorkspace = useCallback(
    async (preservePage = true) => {
      const requestId = ++workspaceRequestRef.current;
      try {
        const data = await api.openRepoWorkspace(activeRepoId);
        if (requestId !== workspaceRequestRef.current || activeRepoIdRef.current !== activeRepoId) {
          return;
        }
        setWorkspace(data);
        setActiveRelPath((prev) => {
          if (preservePage && prev) return prev;
          return initialRelPath ?? findFirstPage(data);
        });
      } catch (e) {
        if (requestId === workspaceRequestRef.current && activeRepoIdRef.current === activeRepoId) {
          setSaveError(String(e));
        }
      }
    },
    [activeRepoId, initialRelPath]
  );

  const refreshDocHealth = useCallback(async () => {
    if (!api.computeDocHealth) return;
    try {
      const report = await api.computeDocHealth(activeRepoId);
      if (mountedRef.current && activeRepoIdRef.current === activeRepoId) {
        setDocHealth(report);
      }
    } catch {
      // keep calm if repo isn't indexed yet
    }
  }, [activeRepoId]);

  useEffect(() => {
    setActiveRelPath(initialRelPath);
    setPage(null);
    setDocHealth(null);
    setIsEditing(false);
    void loadWorkspace(Boolean(initialRelPath));
    void refreshDocHealth();
    return () => {
      workspaceRequestRef.current += 1;
      pageRequestRef.current += 1;
      if (!embeddedInNooki) {
        void api.stopWatching();
      }
    };
  }, [activeRepoId, initialRelPath, embeddedInNooki, loadWorkspace, refreshDocHealth]);

  const refreshWorkspaceTree = useCallback(
    async (preservePage = true) => {
      const requestId = ++workspaceRequestRef.current;
      try {
        const data = await api.refreshRepoTree(activeRepoId);
        if (requestId !== workspaceRequestRef.current || activeRepoIdRef.current !== activeRepoId) {
          return;
        }
        setWorkspace(data);
        onActiveRepoSummaryUpdatedRef.current(data.repo);
        setActiveRelPath((prev) => {
          if (preservePage && prev) return prev;
          return initialRelPath ?? findFirstPage(data);
        });
      } catch (e) {
        if (requestId === workspaceRequestRef.current && activeRepoIdRef.current === activeRepoId) {
          setSaveError(String(e));
        }
      }
    },
    [activeRepoId, initialRelPath]
  );

  // Refresh active workspace summary when returning to the window without recreating the watcher
  useEffect(() => {
    const onFocus = () => {
      void refreshWorkspaceTree(true);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshWorkspaceTree]);

  const loadPage = useCallback(
    async (relPath: string, preserveIfUnchanged = false) => {
      const requestId = ++pageRequestRef.current;
      try {
        const content = await api.readPage(activeRepoId, relPath);
        if (
          requestId !== pageRequestRef.current ||
          activeRepoIdRef.current !== activeRepoId ||
          activeRelPathRef.current !== relPath
        ) {
          return;
        }
        if (
          preserveIfUnchanged &&
          pageRef.current?.rel_path === relPath &&
          bodyRef.current === content.body &&
          JSON.stringify(metaRef.current) === JSON.stringify(content.frontmatter)
        ) {
          setPage((current) =>
            current
              ? { ...current, raw_content: content.raw_content, updated_at: content.updated_at }
              : current
          );
          return;
        }
        setPage(content);
        setBody(content.body);
        setMeta(content.frontmatter);
        setPageVersion((v) => v + 1);
        setSaveState('idle');
        setSaveError(null);
      } catch (e) {
        if (
          requestId === pageRequestRef.current &&
          activeRepoIdRef.current === activeRepoId &&
          activeRelPathRef.current === relPath
        ) {
          setPage(null);
          setBody('');
          setMeta(null);
          setSaveError(String(e));
        }
      }
    },
    [activeRepoId]
  );

  useEffect(() => {
    if (!activeRelPath) {
      pageRequestRef.current += 1;
      setPage(null);
      setBody('');
      setMeta(null);
      return;
    }
    setPage(null);
    setBody('');
    setMeta(null);
    setIsEditing(false);
    void loadPage(activeRelPath);
    return () => {
      pageRequestRef.current += 1;
    };
  }, [activeRelPath, loadPage]);

  // Listen to external file changes from Rust `notify` watcher
  useEffect(() => {
    const unlistenPromise = listen<string>('docs-changed', (event) => {
      if (event.payload !== activeRepoId) return;
      const dirty = activeRelPath
        ? dirtyTargetsRef.current.has(saveKey(activeRepoId, activeRelPath))
        : false;
      void refreshWorkspaceTree(true);
      if (activeRelPath && !dirty) {
        void loadPage(activeRelPath, true);
      }
    });
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, [activeRepoId, activeRelPath, refreshWorkspaceTree, loadPage]);

  const enqueueSave = useCallback((pending: PendingPageSave) => {
    const key = saveKey(pending.repoId, pending.relPath);
    const run = async () => {
      try {
        await api.savePage(
          pending.repoId,
          pending.relPath,
          pending.body,
          pending.isRoot ? null : pending.frontmatter
        );
      } catch (e) {
        if (!pendingSavesRef.current.has(key)) {
          pendingSavesRef.current.set(key, pending);
          dirtyTargetsRef.current.add(key);
        }
        if (mountedRef.current) {
          setSaveState('idle');
          setSaveError(String(e));
        }
        throw e;
      }

      if (!mountedRef.current) return;
      const isLatest = (editVersionsRef.current.get(key) ?? 0) === pending.version;
      if (isLatest) dirtyTargetsRef.current.delete(key);
      const isCurrent =
        activeRepoIdRef.current === pending.repoId && activeRelPathRef.current === pending.relPath;
      if (!isCurrent) return;
      if (!isLatest) {
        setSaveState('saving');
        return;
      }

      setSaveState('saved');
      const workspaceRequestId = ++workspaceRequestRef.current;
      try {
        // Lightweight tree refresh: never tears down the notify watcher or scans unrelated repos
        const [data, content] = await Promise.all([
          api.refreshRepoTree(pending.repoId),
          api.readPage(pending.repoId, pending.relPath),
        ]);
        if (
          workspaceRequestId !== workspaceRequestRef.current ||
          activeRepoIdRef.current !== pending.repoId ||
          activeRelPathRef.current !== pending.relPath ||
          (editVersionsRef.current.get(key) ?? 0) !== pending.version
        ) {
          return;
        }
        setWorkspace(data);
        onActiveRepoSummaryUpdatedRef.current(data.repo);
        setPage((current) =>
          current && current.rel_path === pending.relPath
            ? { ...content, body: current.body, frontmatter: current.frontmatter }
            : current
        );
      } catch (e) {
        if (mountedRef.current && activeRepoIdRef.current === pending.repoId) {
          setSaveError(String(e));
        }
      }
    };
    const task = saveQueueRef.current.then(run, run);
    saveQueueRef.current = task.catch(() => {});
    return task;
  }, []);

  const flushPendingSave = useCallback(async () => {
    for (const timer of saveTimersRef.current.values()) window.clearTimeout(timer);
    saveTimersRef.current.clear();
    const pending = Array.from(pendingSavesRef.current.values());
    pendingSavesRef.current.clear();
    const results = await Promise.allSettled(pending.map((item) => enqueueSave(item)));
    await saveQueueRef.current;
    results.forEach((result, index) => {
      if (result.status !== 'rejected') return;
      const item = pending[index];
      const key = saveKey(item.repoId, item.relPath);
      if (!pendingSavesRef.current.has(key)) {
        pendingSavesRef.current.set(key, item);
        dirtyTargetsRef.current.add(key);
      }
    });
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
  }, [enqueueSave]);

  const scheduleSave = useCallback(
    (nextBody: string, nextMeta: DocPageMeta | null) => {
      if (!activeRelPath || !page || page.rel_path !== activeRelPath) return;
      const key = saveKey(activeRepoId, activeRelPath);
      const version = (editVersionsRef.current.get(key) ?? 0) + 1;
      editVersionsRef.current.set(key, version);
      dirtyTargetsRef.current.add(key);
      const next: PendingPageSave = {
        repoId: activeRepoId,
        relPath: activeRelPath,
        body: nextBody,
        frontmatter: nextMeta,
        isRoot: page.is_root_file,
        version,
      };
      pendingSavesRef.current.set(key, next);
      const previousTimer = saveTimersRef.current.get(key);
      if (previousTimer !== undefined) window.clearTimeout(previousTimer);
      setSaveState('saving');
      setSaveError(null);
      const timer = window.setTimeout(() => {
        saveTimersRef.current.delete(key);
        if (pendingSavesRef.current.get(key) !== next) return;
        pendingSavesRef.current.delete(key);
        void enqueueSave(next).catch(() => {});
      }, 500);
      saveTimersRef.current.set(key, timer);
    },
    [activeRepoId, activeRelPath, page, enqueueSave]
  );

  const cancelPendingSave = useCallback((repoId: string, relPath: string) => {
    const key = saveKey(repoId, relPath);
    const timer = saveTimersRef.current.get(key);
    if (timer !== undefined) window.clearTimeout(timer);
    saveTimersRef.current.delete(key);
    pendingSavesRef.current.delete(key);
    dirtyTargetsRef.current.delete(key);
    editVersionsRef.current.set(key, (editVersionsRef.current.get(key) ?? 0) + 1);
  }, []);

  const selectPage = useCallback(
    (relPath: string) => {
      if (relPath === activeRelPath) return;
      void flushPendingSave()
        .then(() => {
          if (!mountedRef.current) return;
          setPage(null);
          setBody('');
          setMeta(null);
          setActiveRelPath(relPath);
        })
        .catch((e) => {
          if (mountedRef.current) setSaveError(String(e));
        });
    },
    [activeRelPath, flushPendingSave]
  );

  const handleToggleEditing = () => {
    if (isEditing) {
      void flushPendingSave()
        .then(() => {
          if (mountedRef.current) setIsEditing(false);
        })
        .catch((e) => {
          if (mountedRef.current) setSaveError(String(e));
        });
    } else {
      setIsEditing(true);
    }
  };

  const targetKey = `${activeRepoId}:${activeRelPath ?? ''}`;
  const previousTargetRef = useRef(targetKey);
  useEffect(() => {
    if (previousTargetRef.current !== targetKey) {
      previousTargetRef.current = targetKey;
      void flushPendingSave().catch((e) => {
        if (mountedRef.current) setSaveError(String(e));
      });
    }
  }, [targetKey, flushPendingSave]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void flushPendingSave().catch(() => {});
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [flushPendingSave]);

  const handleBodyChange = (nextBody: string) => {
    setBody(nextBody);
    scheduleSave(nextBody, meta);
  };

  const handleMetaChange = (nextMeta: DocPageMeta) => {
    setMeta(nextMeta);
    scheduleSave(body, nextMeta);
  };

  const handleDeletePage = async () => {
    if (!activeRelPath || !workspace || !page || page.rel_path !== activeRelPath) return;
    const title = meta?.title || activeRelPath;
    if (!(await confirmDialog(t.workspace.deletePageConfirm(title)))) return;
    try {
      await flushPendingSave();
      cancelPendingSave(activeRepoId, activeRelPath);
      await api.deletePage(activeRepoId, activeRelPath);
      const updated = await api.openRepoWorkspace(activeRepoId);
      setWorkspace(updated);
      setPage(null);
      setBody('');
      setMeta(null);
      setIsEditing(false);
      setActiveRelPath(findFirstPage(updated));
      onReposChanged();
    } catch (e) {
      setSaveError(String(e));
    }
  };

  const availableDirs = useMemo(
    () => (workspace ? collectDirs(workspace.sections) : []),
    [workspace]
  );

  const pageDriftMap = useMemo(() => {
    const map = new Map<string, PageDriftInfo>();
    for (const item of docHealth?.pages ?? []) {
      map.set(item.rel_path, item);
    }
    return map;
  }, [docHealth]);

  const activeRepoSummary =
    workspace?.repo ?? repos.find((r) => r.id === activeRepoId) ?? repos[0];

  const pageDriftedCount = docHealth?.drifted_pages ?? 0;

  // Silent when in sync; discreet indicator when code changed after docs or mapped pages drifted
  const hasCodeDrift = Boolean(
    pageDriftedCount > 0 ||
      (workspace?.repo.is_git_repo &&
        (workspace.repo.code_commits_since_doc > 0 || workspace.repo.code_dirty_count > 0))
  );

  const driftTooltip = useMemo(() => {
    if (!workspace || !hasCodeDrift) return '';
    const parts: string[] = [];
    if (docHealth && docHealth.drifted_pages > 0) {
      parts.push(t.workspace.driftPagesToSync(docHealth.drifted_pages));
      parts.push(t.workspace.healthBadge(docHealth.overall_score));
    }
    if (workspace.repo.code_commits_since_doc > 0) {
      parts.push(t.workspace.driftCommits(workspace.repo.code_commits_since_doc));
    }
    if (workspace.repo.code_dirty_count > 0) {
      parts.push(t.workspace.driftLocal(workspace.repo.code_dirty_count));
    }
    if (workspace.repo.recent_code_files.length > 0) {
      parts.push(workspace.repo.recent_code_files.slice(0, 5).join(', '));
    }
    return parts.join(' · ');
  }, [workspace, hasCodeDrift, docHealth, t]);

  const handleOpenDriftSync = () => {
    if (pageDriftedCount > 0) {
      setAiInitialInstruction(null);
      setAiInitialTab('project');
      setAiModalOpen(true);
      return;
    }
    const files = workspace?.repo.recent_code_files ?? [];
    setAiInitialTab(null);
    setAiInitialInstruction(t.workspace.driftAiPrompt(files));
    setAiModalOpen(true);
  };

  const hasSyncPending = Boolean(
    workspace?.repo.is_git_repo &&
      (workspace.repo.doc_dirty_count > 0 ||
        workspace.repo.ahead > 0 ||
        workspace.repo.behind > 0)
  );

  return (
    <div className="h-full w-full flex-1 min-w-0 flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Column 1: Single Calm Sidebar (collapsible for multi-view split panes) */}
      {activeRepoSummary && sidebarOpen && (
        <Sidebar
          key={activeRepoId}
          repos={repos}
          activeRepo={activeRepoSummary}
          rootFiles={workspace?.root_files ?? []}
          sections={workspace?.sections ?? []}
          activeRelPath={activeRelPath}
          pageDriftMap={pageDriftMap}
          embeddedInNooki={embeddedInNooki}
          onSelectPage={selectPage}
          onEditPage={(relPath) => {
            selectPage(relPath);
            setIsEditing(true);
          }}
          onOpenAiForPage={(relPath) => {
            selectPage(relPath);
            setAiInitialInstruction(null);
            setAiInitialTab(null);
            setAiModalOpen(true);
          }}
          onNewPage={(dir) => setNewPageDir(dir)}
          onSwitchRepo={onSwitchRepo}
          onAddLocalRepo={onAddLocalRepo}
          onOpenScanModal={onOpenScanModal}
          onRemoveRepo={onRemoveRepo}
          onOpenSearch={onOpenSearch}
          onOpenSettings={onOpenSettings}
          onOpenInitModal={() => setInitModalOpen(true)}
        />
      )}

      {/* Column 2: Spacious Reading / Editing Canvas */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Whisper-quiet top bar */}
        <header
          className={`${embeddedInNooki ? 'h-11 bg-[var(--bg-surface)]' : 'titlebar-drag h-12 bg-[var(--bg-canvas)]'} shrink-0 flex items-center justify-between px-4 border-b`}
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="titlebar-no-drag flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? 'Replier le sommaire des pages' : 'Afficher le sommaire des pages'}
              aria-label={sidebarOpen ? 'Replier le sommaire' : 'Afficher le sommaire'}
              aria-pressed={sidebarOpen}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shrink-0"
            >
              {sidebarOpen ? (
                <PanelLeftClose className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>

            {hasCodeDrift && (
              <button
                type="button"
                onClick={handleOpenDriftSync}
                title={driftTooltip}
                className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors hover:brightness-105 cursor-pointer"
                style={{
                  borderColor:
                    (docHealth?.critical_drift_pages ?? 0) > 0
                      ? 'rgba(185, 28, 28, 0.35)'
                      : 'rgba(217, 119, 6, 0.35)',
                  backgroundColor:
                    (docHealth?.critical_drift_pages ?? 0) > 0
                      ? 'rgba(185, 28, 28, 0.1)'
                      : 'rgba(217, 119, 6, 0.1)',
                  color:
                    (docHealth?.critical_drift_pages ?? 0) > 0
                      ? 'var(--status-danger)'
                      : 'var(--status-warning)',
                }}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    backgroundColor:
                      (docHealth?.critical_drift_pages ?? 0) > 0
                        ? 'var(--status-danger)'
                        : 'var(--status-warning)',
                  }}
                />
                <span className="truncate">
                  {pageDriftedCount > 0
                    ? t.workspace.driftPagesToSync(pageDriftedCount)
                    : t.workspace.driftLabel}
                </span>
                {docHealth && docHealth.total_pages > 0 && (
                  <span className="font-mono text-[10.5px] opacity-80">
                    {docHealth.overall_score}%
                  </span>
                )}
              </button>
            )}

            {isEditing && saveState === 'saving' && (
              <span className="text-xs text-[var(--text-muted)]">{t.common.saving}</span>
            )}
            {isEditing && saveState === 'saved' && (
              <span className="text-xs text-[var(--status-success)] inline-flex items-center gap-1">
                <Check className="w-3.5 h-3.5" /> {t.common.saved}
              </span>
            )}
          </div>

          <div className="titlebar-no-drag flex items-center gap-1.5">
            {page && activeRelPath && (
              <button
                type="button"
                onClick={handleToggleEditing}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  isEditing
                    ? 'text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
                }`}
                style={isEditing ? { backgroundColor: 'var(--accent)' } : undefined}
              >
                {isEditing ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>{t.workspace.doneEditing}</span>
                  </>
                ) : (
                  <>
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{t.workspace.editButton}</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setAiInitialInstruction(null);
                setAiInitialTab(null);
                setAiModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>{t.aiModal.buttonLabel}</span>
            </button>

            {workspace?.repo.is_git_repo && (
              <button
                type="button"
                onClick={() => setGitModalOpen(true)}
                className="relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t.workspace.syncButton}</span>
                {hasSyncPending && (
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: 'var(--status-warning)' }}
                  />
                )}
              </button>
            )}
          </div>
        </header>

        {saveError && (
          <div
            role="alert"
            className="px-6 py-2 text-xs text-[var(--status-danger)] bg-[var(--bg-surface)] border-b"
            style={{ borderColor: 'var(--status-danger)' }}
          >
            {saveError}
          </div>
        )}

        {/* Main Scrollable Content */}
        <main className="nooki-docs-main flex-1 overflow-y-auto scroller">
          {!workspace || !page || !activeRelPath || page.rel_path !== activeRelPath ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto">
              <NookiIcon
                alt="Nooki"
                className="w-16 h-16 rounded-2xl opacity-90 mb-4 object-cover shadow-sm"
              />
              <h2 className="text-base font-semibold">{t.workspace.noPageSelected}</h2>
              <p className="text-xs text-[var(--text-muted)] mt-1.5 leading-relaxed">
                {t.workspace.noPageHint}
              </p>
              {workspace && !workspace.repo.initialized && (
                <button
                  type="button"
                  onClick={() => setInitModalOpen(true)}
                  className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {t.workspace.initButton}
                </button>
              )}
            </div>
          ) : (
            <div className="max-w-3xl mx-auto pb-24">
              <PageHeader
                relPath={activeRelPath}
                isRootFile={page.is_root_file}
                body={body}
                meta={meta}
                readOnly={!isEditing}
                onChangeMeta={handleMetaChange}
                onDeletePage={!page.is_root_file ? () => void handleDeletePage() : undefined}
              />

              {isEditing ? (
                <Suspense
                  fallback={
                    <div className="py-10 text-center text-sm text-[var(--text-muted)]">
                      {t.common.loading}
                    </div>
                  }
                >
                  <NotionEditor
                    repoId={activeRepoId}
                    repoPath={workspace.repo.path}
                    relPath={activeRelPath}
                    initialBody={body}
                    pageKey={`${activeRepoId}:${activeRelPath}:${pageVersion}`}
                    readOnly={false}
                    onBodyChange={handleBodyChange}
                  />
                </Suspense>
              ) : (
                <MarkdownReader
                  repoPath={workspace.repo.path}
                  relPath={activeRelPath}
                  body={body}
                  onNavigateMarkdown={selectPage}
                />
              )}
            </div>
          )}
        </main>
      </div>

      {/* Column 3: Non-blocking Collapsible AI Harness Run Drawer */}
      {workspace && (
        <RunDrawer
          open={aiModalOpen}
          repoId={activeRepoId}
          repoPath={workspace.repo.path}
          repoName={workspace.repo.name}
          activeRelPath={activeRelPath}
          currentBody={body}
          initialInstruction={aiInitialInstruction}
          initialTab={aiInitialTab}
          docHealth={docHealth}
          availableDirs={availableDirs}
          onOpen={() => setAiModalOpen(true)}
          onClose={() => {
            setAiModalOpen(false);
            setAiInitialInstruction(null);
            setAiInitialTab(null);
          }}
          onOpenSettings={onOpenSettings}
          onApplyEdit={(targetRelPath, nextBody, provenance) => {
            if (targetRelPath === activeRelPath) {
              const nextMeta =
                provenance && meta ? { ...meta, docnook: provenance } : meta;
              setBody(nextBody);
              if (nextMeta !== meta) setMeta(nextMeta);
              setPageVersion((v) => v + 1);
              scheduleSave(nextBody, nextMeta);
              void refreshDocHealth();
            } else {
              void api
                .readPage(activeRepoId, targetRelPath)
                .then((targetPage) => {
                  const targetMeta =
                    provenance && targetPage.frontmatter
                      ? { ...targetPage.frontmatter, docnook: provenance }
                      : targetPage.frontmatter;
                  return api.savePage(
                    activeRepoId,
                    targetRelPath,
                    nextBody,
                    targetPage.is_root_file ? null : targetMeta
                  );
                })
                .then(() => {
                  void refreshWorkspaceTree(true);
                  void refreshDocHealth();
                })
                .catch((e) => setSaveError(String(e)));
            }
          }}
          onCreatedPage={(newRelPath) => {
            void refreshWorkspaceTree(true).then(() => {
              setActiveRelPath(newRelPath);
              void refreshDocHealth();
            });
          }}
          onProposalsApplied={(applied, openCommitModal) => {
            void refreshWorkspaceTree(true);
            void refreshDocHealth();
            onReposChanged();
            if (activeRelPath && applied.applied_paths.includes(activeRelPath)) {
              void loadPage(activeRelPath, false);
            } else if (!activeRelPath && applied.applied_paths[0]) {
              setActiveRelPath(applied.applied_paths[0]);
            }
            showToast(t.aiModal.proposalsAppliedToast(applied.applied_paths.length));
            if (openCommitModal && workspace.repo.is_git_repo) {
              setGitInitialMessage(applied.suggested_commit_message);
              setGitModalOpen(true);
            }
          }}
          onAutoAppliedChange={() => {
            void refreshWorkspaceTree(true);
            void refreshDocHealth();
            onReposChanged();
          }}
        />
      )}

      {/* Modals */}
      {workspace && (
        <>

          <InitDocNookModal
            open={initModalOpen}
            repo={workspace.repo}
            onClose={() => setInitModalOpen(false)}
            onInitialized={() => {
              void loadWorkspace(false);
              onReposChanged();
            }}
          />

          <NewPageModal
            open={newPageDir !== null}
            repoId={activeRepoId}
            defaultParentDir={newPageDir ?? 'docs'}
            availableDirs={availableDirs}
            onClose={() => setNewPageDir(null)}
            onCreated={(newRelPath) => {
              void loadWorkspace(true).then(() => {
                setActiveRelPath(newRelPath);
                setIsEditing(true);
              });
              onReposChanged();
            }}
          />

          <CommitSyncModal
            open={gitModalOpen}
            repoId={activeRepoId}
            initialMessage={gitInitialMessage}
            onClose={() => {
              setGitModalOpen(false);
              setGitInitialMessage(null);
            }}
            onSynced={(msg) => {
              void loadWorkspace(true);
              void refreshDocHealth();
              onReposChanged();
              if (activeRelPath) void loadPage(activeRelPath, true);
              if (msg) showToast(msg);
            }}
            onOpenConflicts={(nextConflicts) => setConflicts(nextConflicts)}
          />

          <ConflictResolutionModal
            open={conflicts.length > 0}
            repoId={activeRepoId}
            conflicts={conflicts}
            onClose={() => setConflicts([])}
            onResolved={() => {
              setConflicts([]);
              void loadWorkspace(true);
              onReposChanged();
              if (activeRelPath) void loadPage(activeRelPath);
              showToast(t.conflicts.allResolved);
            }}
          />
        </>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-6 z-50 px-4 py-2.5 rounded-xl border text-xs font-medium bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-lg"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
