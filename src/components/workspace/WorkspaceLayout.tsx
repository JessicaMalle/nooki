import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import {
  Check,
  GitBranch,
  History,
  Home,
  Lock,
  Search,
  Settings,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { PageHeader } from '@/components/editor/PageHeader';
import { TableOfContents } from '@/components/editor/TableOfContents';
import { CommitSyncModal } from '@/components/git/CommitSyncModal';
import { ConflictResolutionModal } from '@/components/git/ConflictResolutionModal';
import { FileHistoryPanel } from '@/components/git/FileHistoryPanel';
import { AiDocModal } from '@/components/modals/AiDocModal';
import { InitDocNookModal } from '@/components/modals/InitDocNookModal';
import { NewPageModal } from '@/components/modals/NewPageModal';
import { Sidebar } from '@/components/workspace/Sidebar';
import { extractHeadingsFromMarkdown } from '@/editor/headings';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type {
  DocPageContent,
  DocPageMeta,
  DocTreeNode,
  GitConflictFile,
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
  onBackHome: () => void;
  onSwitchRepo: (repoId: string) => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onReposChanged: () => void;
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
        out.push({ path: n.dir_path, label: `${prefix}${n.icon} ${n.title}` });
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
  onBackHome,
  onSwitchRepo,
  onOpenSearch,
  onOpenSettings,
  onReposChanged,
}: WorkspaceLayoutProps) {
  const { t } = useI18n();
  const [workspace, setWorkspace] = useState<RepoWorkspaceData | null>(null);
  const [activeRelPath, setActiveRelPath] = useState<string | null>(initialRelPath);
  const [page, setPage] = useState<DocPageContent | null>(null);
  const [body, setBody] = useState('');
  const [meta, setMeta] = useState<DocPageMeta | null>(null);
  const [pageVersion, setPageVersion] = useState(0);
  const [readOnly, setReadOnly] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [gitModalOpen, setGitModalOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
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

  pageRef.current = page;
  bodyRef.current = body;
  metaRef.current = meta;
  const pageRequestRef = useRef(0);
  const workspaceRequestRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const editorScrollRef = useRef<HTMLDivElement>(null);

  activeRepoIdRef.current = activeRepoId;
  activeRelPathRef.current = activeRelPath;
  onReposChangedRef.current = onReposChanged;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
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

  useEffect(() => {
    setActiveRelPath(initialRelPath);
    setPage(null);
    setHistoryOpen(false);
    void loadWorkspace(Boolean(initialRelPath));
    return () => {
      workspaceRequestRef.current += 1;
      pageRequestRef.current += 1;
      void api.stopWatching();
    };
  }, [activeRepoId, initialRelPath, loadWorkspace]);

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
      void loadWorkspace(true);
      onReposChanged();
      if (activeRelPath && !dirty) {
        void loadPage(activeRelPath, true);
      }
    });
    return () => {
      void unlistenPromise.then((fn) => fn());
    };
  }, [activeRepoId, activeRelPath, loadWorkspace, loadPage, onReposChanged]);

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
      onReposChangedRef.current();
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
        const [data, content] = await Promise.all([
          api.openRepoWorkspace(pending.repoId),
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
      setActiveRelPath(findFirstPage(updated));
      onReposChanged();
    } catch (e) {
      setSaveError(String(e));
    }
  };

  const headings = useMemo(() => extractHeadingsFromMarkdown(body), [body]);
  const availableDirs = useMemo(
    () => (workspace ? collectDirs(workspace.sections) : []),
    [workspace]
  );

  const jumpToHeading = (index: number) => {
    const container = editorScrollRef.current;
    if (!container) return;
    const nodes = container.querySelectorAll(
      '.ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4, .ProseMirror h5, .ProseMirror h6'
    );
    const target = nodes[index];
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="h-full flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Left Project Switcher Rail */}
      <nav
        className="w-[78px] shrink-0 border-r flex flex-col items-center pb-3 gap-2 bg-[var(--bg-rail)]"
        style={{ borderColor: 'var(--border-subtle)' }}
        aria-label="Projects"
      >
        {/* Dedicated macOS traffic-lights spacer / drag zone matching h-12 header */}
        <div className="titlebar-drag h-12 w-full shrink-0" />

        <button
          type="button"
          onClick={onBackHome}
          title={t.workspace.library}
          className="w-10 h-10 rounded-xl flex items-center justify-center transition-colors hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer shrink-0"
        >
          <Home className="w-4 h-4" />
        </button>

        <div className="w-8 h-px bg-[var(--border-subtle)] my-0.5 shrink-0" />

        <div className="flex-1 w-full overflow-y-auto scroller flex flex-col items-center gap-2.5 px-3 py-1.5">
          {repos.map((r) => {
            const active = r.id === activeRepoId;
            return (
              <button
                key={r.id}
                type="button"
                title={r.name}
                onClick={() => onSwitchRepo(r.id)}
                className={`relative w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-lg transition-all cursor-pointer ${
                  active
                    ? 'bg-[var(--bg-surface)] shadow-sm ring-2 ring-[var(--accent)]'
                    : 'hover:bg-[var(--bg-hover)] opacity-80 hover:opacity-100'
                }`}
              >
                <span>{r.icon || '📚'}</span>
                {r.doc_dirty_count > 0 && (
                  <span
                    className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2"
                    style={{
                      backgroundColor: 'var(--status-warning)',
                      borderColor: 'var(--bg-rail)',
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          title={t.home.settings}
          className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center transition-colors hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <Settings className="w-4 h-4" />
        </button>
      </nav>

      {/* Doc Tree Sidebar */}
      {workspace && (
        <Sidebar
          key={activeRepoId}
          repoName={workspace.repo.name}
          repoIcon={workspace.repo.icon}
          rootFiles={workspace.root_files}
          sections={workspace.sections}
          activeRelPath={activeRelPath}
          onSelectPage={selectPage}
          onNewPage={(dir) => setNewPageDir(dir)}
        />
      )}

      {/* Main Editor Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Workspace Header */}
        <header
          className="titlebar-drag h-12 shrink-0 flex items-center justify-between px-4 border-b bg-[var(--bg-surface)]"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="titlebar-no-drag flex items-center gap-2 min-w-0">
            {workspace?.repo.is_git_repo && (
              <span className="inline-flex items-center gap-1.5 text-xs font-mono px-2.5 py-1 rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                <GitBranch className="w-3.5 h-3.5 text-[var(--accent)]" />
                {workspace.repo.branch ?? 'HEAD'}
              </span>
            )}

            {saveState === 'saving' && (
              <span className="text-xs text-[var(--text-muted)]">{t.common.saving}</span>
            )}
            {saveState === 'saved' && (
              <span className="text-xs text-[var(--status-success)] inline-flex items-center gap-1">
                <Check className="w-3.5 h-3.5" /> {t.common.saved}
              </span>
            )}
          </div>

          <div className="titlebar-no-drag flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSearch}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Search className="w-3.5 h-3.5 text-[var(--accent)]" />
              <kbd className="font-mono text-[10px]">⌘K</kbd>
            </button>

            <button
              type="button"
              onClick={() => setAiModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border bg-[var(--accent-soft)] text-[var(--accent)] hover:brightness-105 transition-all cursor-pointer"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t.aiModal.buttonLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => setReadOnly((r) => !r)}
              aria-label={readOnly ? t.workspace.unlockTooltip : t.workspace.lockTooltip}
              title={readOnly ? t.workspace.unlockTooltip : t.workspace.lockTooltip}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer ${
                readOnly
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                  : 'bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
              }`}
              style={{ borderColor: readOnly ? 'var(--accent)' : 'var(--border-subtle)' }}
            >
              {readOnly ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              {readOnly && <span>{t.workspace.readMode}</span>}
            </button>

            {workspace?.repo.is_git_repo && activeRelPath && (
              <button
                type="button"
                onClick={() => setHistoryOpen((o) => !o)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer ${
                  historyOpen
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                }`}
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <History className="w-3.5 h-3.5" />
                <span>{t.workspace.history}</span>
              </button>
            )}

            {workspace?.repo.is_git_repo && (
              <button
                type="button"
                onClick={() => setGitModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>{t.workspace.commitSync}</span>
                {workspace.repo.doc_dirty_count > 0 && (
                  <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-white/25 text-[10px] font-bold">
                    {workspace.repo.doc_dirty_count}
                  </span>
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

        {/* Non-destructive Init DocNook Banner */}
        {workspace && !workspace.repo.initialized && (
          <div
            className="px-6 py-3 border-b flex flex-wrap items-center justify-between gap-3 bg-[var(--accent-soft)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center gap-2.5 text-xs">
              <Sparkles className="w-4 h-4 text-[var(--accent)] shrink-0" />
              <div>
                <span className="font-semibold text-[var(--text-primary)]">
                  {t.workspace.initBannerTitle}
                </span>
                <span className="text-[var(--text-secondary)] ml-2">
                  {t.workspace.initBannerDesc}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setInitModalOpen(true)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-white shrink-0 cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {t.workspace.initButton}
            </button>
          </div>
        )}

        {/* Editor Canvas + Right TOC / History Drawer */}
        <div className="flex-1 flex min-h-0">
          <div ref={editorScrollRef} className="flex-1 overflow-y-auto scroller px-8 md:px-14 py-8">
            {!workspace || !page || !activeRelPath || page.rel_path !== activeRelPath ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto">
                <img
                  src="/nooki.png"
                  alt="Nooki"
                  className="w-16 h-16 opacity-85 mb-4 object-contain"
                />
                <h2 className="text-base font-semibold">{t.workspace.noPageSelected}</h2>
                <p className="text-xs text-[var(--text-muted)] mt-1">{t.workspace.noPageHint}</p>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto pb-24">
                <PageHeader
                  repoName={workspace.repo.name}
                  relPath={activeRelPath}
                  isRootFile={page.is_root_file}
                  meta={meta}
                  readOnly={readOnly}
                  onChangeMeta={handleMetaChange}
                  onDeletePage={!page.is_root_file ? () => void handleDeletePage() : undefined}
                />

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
                    readOnly={readOnly}
                    onBodyChange={handleBodyChange}
                  />
                </Suspense>
              </div>
            )}
          </div>

          {historyOpen && activeRelPath && page ? (
            <FileHistoryPanel
              repoId={activeRepoId}
              relPath={activeRelPath}
              currentRaw={page.raw_content}
              onClose={() => setHistoryOpen(false)}
              onRestored={() => {
                void loadPage(activeRelPath);
                void loadWorkspace(true);
                onReposChanged();
                showToast(t.history.restored);
              }}
            />
          ) : (
            page && <TableOfContents headings={headings} onJumpToHeading={jumpToHeading} />
          )}
        </div>
      </div>

      {/* Modals */}
      {workspace && (
        <>
          <AiDocModal
            open={aiModalOpen}
            repoId={activeRepoId}
            repoName={workspace.repo.name}
            activeRelPath={activeRelPath}
            currentBody={body}
            availableDirs={availableDirs}
            onClose={() => setAiModalOpen(false)}
            onOpenSettings={onOpenSettings}
            onApplyEdit={(nextBody) => {
              setBody(nextBody);
              setPageVersion((v) => v + 1);
              scheduleSave(nextBody, meta);
            }}
            onCreatedPage={(newRelPath) => {
              void loadWorkspace(true).then(() => {
                setActiveRelPath(newRelPath);
              });
              onReposChanged();
            }}
          />

          <InitDocNookModal
            open={initModalOpen}
            repo={workspace.repo}
            onClose={() => setInitModalOpen(false)}
            onInitialized={() => {
              void loadWorkspace(true);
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
              });
              onReposChanged();
            }}
          />

          <CommitSyncModal
            open={gitModalOpen}
            repoId={activeRepoId}
            onClose={() => setGitModalOpen(false)}
            onSynced={(toastMsg) => {
              void loadWorkspace(true);
              if (activeRelPath) void loadPage(activeRelPath);
              onReposChanged();
              if (toastMsg) showToast(toastMsg);
            }}
            onOpenConflicts={(list) => setConflicts(list)}
          />

          <ConflictResolutionModal
            open={conflicts.length > 0}
            repoId={activeRepoId}
            conflicts={conflicts}
            onClose={() => setConflicts([])}
            onResolved={() => {
              setConflicts([]);
              void loadWorkspace(true);
              if (activeRelPath) void loadPage(activeRelPath);
              onReposChanged();
              showToast(t.conflicts.allResolved);
            }}
          />
        </>
      )}

      {/* Floating confirmation toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl border shadow-xl text-xs font-medium bg-[var(--bg-surface)] text-[var(--text-primary)]"
          style={{ borderColor: 'var(--status-success)' }}
        >
          <Check className="w-4 h-4 text-[var(--status-success)] shrink-0" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
