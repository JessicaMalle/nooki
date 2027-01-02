import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@/lib/windowEvents';
import {
  BookOpen,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  ExternalLink,
  FolderOpen,
  GitBranch,
  Kanban,
  LayoutGrid,
  Link2,
  Maximize2,
  MoreHorizontal,
  NotebookPen,
  Palette,
  PanelBottom,
  Pencil,
  Rows2,
  Server,
  Terminal as TerminalIcon,
  Users,
  X,
} from 'lucide-react';
import {
  ProjectSplitCanvas,
  type ProjectViewOption,
} from '@/components/project/ProjectSplitCanvas';
import {
  MAX_UPPER_PROJECT_PANES,
  buildPresetProjectLayout,
  clampBottomTerminalRatio,
  countProjectLeaves,
  createInitialProjectLayout,
  createProjectLeaf,
  findProjectLeafById,
  findProjectLeafByView,
  listProjectLeaves,
  loadPersistedProjectLayout,
  removeProjectPane,
  replaceProjectPaneView,
  sanitizeProjectLayout,
  savePersistedProjectLayout,
  splitProjectPane,
  updateProjectSplitRatio,
  type ProjectLayoutPresetId,
  type ProjectSplitDirection,
  type ProjectWorkspaceLayoutState,
} from '@/components/project/projectSplitLayout';
import type { TerminalExternalDraft } from '@/components/terminal/TerminalWorkspace';
import { useModules } from '@/context/ModulesContext';
import { useContextMenu } from '@/context/ContextMenuContext';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { writeClipboardText } from '@/lib/clipboard';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, getLucideIconById } from '@/lib/projectIcons';
import { api } from '@/lib/tauri';
import { ProjectRoots } from './ProjectRoots';
import type {
  NookiConfig,
  ProjectOpState,
  ProjectTabMode,
  RepoSummary,
  SpaceEntry,
  TerminalSessionsChangedEvent,
} from '@/types';

const GitWorkspace = lazy(() =>
  import('@/components/git/GitWorkspace').then((m) => ({ default: m.GitWorkspace }))
);
const WorkspaceLayout = lazy(() =>
  import('@/components/workspace/WorkspaceLayout').then((m) => ({ default: m.WorkspaceLayout }))
);
const TicketsWorkspace = lazy(() =>
  import('@/components/tickets/TicketsWorkspace').then((m) => ({ default: m.TicketsWorkspace }))
);
const TasksWorkspace = lazy(() =>
  import('@/components/tasks/TasksWorkspace').then((m) => ({ default: m.TasksWorkspace }))
);
const TerminalWorkspace = lazy(() =>
  import('@/components/terminal/TerminalWorkspace').then((m) => ({ default: m.TerminalWorkspace }))
);
const GrimoireWorkspace = lazy(() =>
  import('@/components/notes/GrimoireWorkspace').then((m) => ({ default: m.GrimoireWorkspace }))
);
const CollaborationWorkspace = lazy(() =>
  import('@/components/collaboration/Collaboration').then((m) => ({
    default: m.CollaborationWorkspace,
  }))
);

interface ProjectWorkspaceProps {
  space: SpaceEntry;
  config: NookiConfig;
  repos: RepoSummary[];
  initialMode?: ProjectTabMode;
  initialDocRelPath?: string | null;
  initialTicketId?: string | null;
  onConsumeInitialTicket?: () => void;
  opState: ProjectOpState;
  refreshSignal: number;
  isDetached?: boolean;
  onPatchOp: (spaceId: string, patch: Partial<ProjectOpState>) => void;
  onSwitchRepo: (repoId: string) => void;
  onAddLocalRepo: () => void;
  onOpenScanModal: () => void;
  onRemoveRepo: (repoId: string) => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenLinkedSsh?: (hostId: string, remotePath?: string | null) => void;
  onRenameSpace?: () => void;
  onCustomizeSpace: () => void;
  onReposChanged: () => void;
  onActiveRepoSummaryUpdated: (summary: RepoSummary) => void;
  onConfigChanged: () => void;
  onToast: (msg: string) => void;
}

function formatShortPath(fullPath: string): string {
  const homeNormalized = fullPath.replace(/^\/Users\/[^/]+/, '~');
  const parts = homeNormalized.split('/').filter(Boolean);
  if (parts.length <= 3) return homeNormalized;
  return `${parts[0]}/…/${parts.slice(-2).join('/')}`;
}

const LAYOUT_PRESETS: Array<{
  id: ProjectLayoutPresetId;
  title: string;
  desc: string;
}> = [
  {
    id: 'single',
    title: 'Focus (1 vue)',
    desc: 'Plein écran sur la vue courante',
  },
  {
    id: 'doc_git_terminal',
    title: 'Cockpit : Docs | Git + Étage Terminal',
    desc: 'Docs à gauche, changements Git à droite, Terminal en bas',
  },
  {
    id: 'doc_terminal',
    title: 'Builder : Docs + Étage Terminal',
    desc: 'Écrire la doc/spec tout en faisant tourner le projet',
  },
  {
    id: 'tickets_terminal',
    title: 'Agent & Kanban : Tickets + Étage Terminal',
    desc: 'Suivre le Kanban en haut et piloter un agent IA en bas',
  },
  {
    id: 'tickets_collaboration',
    title: 'Studio Équipe : Tickets | Équipe & Portail',
    desc: 'Kanban synchronisé à gauche, discussions et portail client à droite',
  },
  {
    id: 'doc_tickets',
    title: 'Cadrage : Docs | Tickets',
    desc: 'Transformer une spécification en tickets actionnables',
  },
  {
    id: 'git_terminal',
    title: 'Code & Shell : Git + Étage Terminal',
    desc: 'Inspecter les diffs Git avec le terminal sous les yeux',
  },
];

export function ProjectWorkspace({
  space,
  config,
  repos,
  initialMode,
  initialDocRelPath,
  initialTicketId,
  onConsumeInitialTicket,
  opState,
  refreshSignal,
  isDetached,
  onPatchOp,
  onSwitchRepo,
  onAddLocalRepo,
  onOpenScanModal,
  onRemoveRepo,
  onOpenSearch,
  onOpenSettings,
  onOpenLinkedSsh,
  onRenameSpace,
  onCustomizeSpace,
  onReposChanged,
  onActiveRepoSummaryUpdated,
  onConfigChanged,
  onToast,
}: ProjectWorkspaceProps) {
  const modules = useModules();
  const { openContextMenu } = useContextMenu();
  const bridgeMode = config.ui_bridge_mode ?? true;
  const projectRootsLayout = config.project_layouts?.[space.id];
  const [selected, setSelected] = useState(space.id);
  const target =
    selected === space.id
      ? space
      : projectRootsLayout?.roots.find((root) => root.id === selected);
  const managed = selected === space.id && !!projectRootsLayout?.managed;
  const [inspection, setInspection] = useState<{
    id: string;
    git: boolean;
    exists: boolean;
  } | null>(null);

  useEffect(() => {
    if (!target || managed) return;
    let active = true;
    api
      .inspectDirectory(target.path)
      .then((result) => {
        if (active) {
          setInspection({ id: target.id, git: result.is_git_repo, exists: result.is_dir });
        }
      })
      .catch(() => {
        if (active) setInspection({ id: target.id, git: false, exists: false });
      });
    return () => {
      active = false;
    };
  }, [target, managed, refreshSignal]);

  const available = !!target && (managed || (inspection?.id === selected && inspection.exists));
  const gitAvailable = Boolean(available && !managed && inspection?.git);

  const grimoires = useMemo(
    () => config.spaces.filter((s) => s.kind === 'grimoire'),
    [config.spaces]
  );
  const linkedGrimoire = useMemo(
    () => grimoires.find((g) => g.id === space.linked_grimoire_id) ?? null,
    [grimoires, space.linked_grimoire_id]
  );

  const allowedViews = useMemo(() => {
    const set = new Set<ProjectTabMode>();
    if (modules.git) set.add('git');
    if (modules.docs) set.add('docs');
    if (modules.tickets) set.add('tickets');
    if (modules.tasks) set.add('tasks');
    if (modules.terminal) set.add('terminal');
    if (modules.grimoires && linkedGrimoire) set.add('linked_notes');
    if (!isDetached) set.add('collaboration');
    if (set.size === 0) set.add('git');
    return set;
  }, [modules, linkedGrimoire, isDetached]);

  const fallbackTab: ProjectTabMode = useMemo(() => {
    if (modules.git && !managed) return 'git';
    if (modules.docs) return 'docs';
    if (modules.tickets) return 'tickets';
    if (modules.tasks) return 'tasks';
    if (modules.terminal && !managed) return 'terminal';
    return modules.git ? 'git' : 'docs';
  }, [modules, managed]);

  const availableViewOptions = useMemo<ProjectViewOption[]>(() => {
    const opts: ProjectViewOption[] = [];
    if (modules.git) opts.push({ id: 'git', label: 'Git' });
    if (modules.docs) opts.push({ id: 'docs', label: 'Docs' });
    if (modules.tickets) opts.push({ id: 'tickets', label: 'Tickets' });
    if (modules.tasks) {
      opts.push({ id: 'tasks', label: bridgeMode ? 'Checklists' : 'Tâches' });
    }
    if (modules.terminal) opts.push({ id: 'terminal', label: 'Terminal' });
    if (modules.grimoires && linkedGrimoire) {
      opts.push({ id: 'linked_notes', label: linkedGrimoire.name });
    }
    if (!isDetached) {
      opts.push({ id: 'collaboration', label: 'Équipe' });
    }
    return opts;
  }, [modules, linkedGrimoire, bridgeMode, isDetached]);

  const [layout, setLayout] = useState<ProjectWorkspaceLayoutState>(() => {
    if (initialMode) {
      return sanitizeProjectLayout(
        createInitialProjectLayout(initialMode),
        allowedViews,
        fallbackTab
      );
    }
    const persisted = loadPersistedProjectLayout(space.id);
    if (persisted) {
      return sanitizeProjectLayout(persisted, allowedViews, fallbackTab);
    }
    return createInitialProjectLayout(fallbackTab);
  });

  const [jumpRelPath, setJumpRelPath] = useState<string | null>(initialDocRelPath ?? null);
  const [terminalDraft, setTerminalDraft] = useState<TerminalExternalDraft | null>(null);
  const [activeTicketsCount, setActiveTicketsCount] = useState(0);
  const [lockedTicketsCount, setLockedTicketsCount] = useState(0);
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [actionsSubView, setActionsSubView] = useState<'root' | 'ssh' | 'grimoire'>('root');
  const [sshPathDraft, setSshPathDraft] = useState('');
  const [activeTerminalCount, setActiveTerminalCount] = useState(0);
  const linkMenuRef = useRef<HTMLDivElement>(null);

  const sshHosts = useMemo(() => config.ssh?.hosts ?? [], [config.ssh?.hosts]);
  const linkedSsh = config.ssh?.project_links?.[space.id] ?? null;
  const linkedSshHost = useMemo(
    () => (linkedSsh ? sshHosts.find((h) => h.id === linkedSsh.host_id) ?? null : null),
    [linkedSsh, sshHosts]
  );

  // Restore per-project layout when switching active space
  useEffect(() => {
    if (initialMode) {
      setLayout(
        sanitizeProjectLayout(createInitialProjectLayout(initialMode), allowedViews, fallbackTab)
      );
      return;
    }
    const persisted = loadPersistedProjectLayout(space.id);
    setLayout(
      persisted
        ? sanitizeProjectLayout(persisted, allowedViews, fallbackTab)
        : createInitialProjectLayout(fallbackTab)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [space.id, initialMode]);

  // Sanitize layout whenever enabled modules change
  useEffect(() => {
    setLayout((prev) => sanitizeProjectLayout(prev, allowedViews, fallbackTab));
  }, [allowedViews, fallbackTab]);

  // Persist layout per project (main window only)
  useEffect(() => {
    if (!isDetached) {
      savePersistedProjectLayout(space.id, layout);
    }
  }, [space.id, layout, isDetached]);

  useEffect(() => {
    setSshPathDraft(linkedSsh?.remote_path ?? '');
  }, [linkedSsh?.remote_path, space.id]);

  useEffect(() => {
    if (!actionsMenuOpen && !layoutMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!linkMenuRef.current?.contains(e.target as Node)) {
        setActionsMenuOpen(false);
        setActionsSubView('root');
        setLayoutMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActionsMenuOpen(false);
        setActionsSubView('root');
        setLayoutMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [actionsMenuOpen, layoutMenuOpen]);

  const upperLeaves = useMemo(() => listProjectLeaves(layout.root), [layout.root]);
  const focusedLeaf = useMemo(
    () => findProjectLeafById(layout.root, layout.focusedPaneId) ?? upperLeaves[0],
    [layout.root, layout.focusedPaneId, upperLeaves]
  );
  const activeMode = focusedLeaf.view;

  const visibleUpperViews = useMemo(
    () => new Set(upperLeaves.map((l) => l.view)),
    [upperLeaves]
  );

  const navigateOrSplitView = useCallback(
    (targetView: ProjectTabMode, splitRequested = false) => {
      if (!allowedViews.has(targetView)) return;

      setLayout((prev) => {
        const leaves = listProjectLeaves(prev.root);
        const currentFocus =
          findProjectLeafById(prev.root, prev.focusedPaneId) ?? leaves[0];

        // Special handling when Option+Clicking Terminal -> toggles the bottom Étage Terminal!
        if (targetView === 'terminal' && splitRequested) {
          if (leaves.length === 1 && leaves[0].view === 'terminal') {
            const restored = createProjectLeaf(prev.lastNonTerminalView);
            return {
              ...prev,
              root: restored,
              focusedPaneId: restored.paneId,
              bottomTerminalOpen: true,
            };
          }
          return {
            ...prev,
            bottomTerminalOpen: !prev.bottomTerminalOpen,
          };
        }

        // If the requested view is already visible in one of the upper panes:
        const existingLeaf = findProjectLeafByView(prev.root, targetView);
        if (existingLeaf) {
          if (splitRequested && leaves.length > 1) {
            // Option+clicking an already-split secondary view closes that split cleanly
            const pruned = removeProjectPane(prev.root, existingLeaf.paneId);
            if (pruned) {
              const nextLeaves = listProjectLeaves(pruned);
              return {
                ...prev,
                root: pruned,
                focusedPaneId: nextLeaves[0].paneId,
              };
            }
          }
          return {
            ...prev,
            focusedPaneId: existingLeaf.paneId,
            lastNonTerminalView:
              targetView !== 'terminal' ? targetView : prev.lastNonTerminalView,
          };
        }

        // Option+Click on a non-visible view -> split side-by-side next to focused pane!
        if (splitRequested && leaves.length < MAX_UPPER_PROJECT_PANES) {
          const { root: nextRoot, newPaneId } = splitProjectPane(
            prev.root,
            currentFocus.paneId,
            'horizontal',
            targetView
          );
          if (newPaneId) {
            return {
              ...prev,
              root: nextRoot,
              focusedPaneId: newPaneId,
              lastNonTerminalView:
                targetView !== 'terminal' ? targetView : prev.lastNonTerminalView,
            };
          }
        }

        // Normal Click: replace the focused pane's view
        const nextRoot = replaceProjectPaneView(prev.root, currentFocus.paneId, targetView);
        const nextLeaves = listProjectLeaves(nextRoot);
        const onlySingleTerminal =
          nextLeaves.length === 1 && nextLeaves[0].view === 'terminal';
        return {
          ...prev,
          root: nextRoot,
          bottomTerminalOpen: onlySingleTerminal ? false : prev.bottomTerminalOpen,
          lastNonTerminalView:
            targetView !== 'terminal' ? targetView : prev.lastNonTerminalView,
        };
      });
    },
    [allowedViews]
  );

  const toggleBottomTerminal = useCallback(() => {
    if (!modules.terminal) return;
    setLayout((prev) => {
      const leaves = listProjectLeaves(prev.root);
      // If user is currently on full-screen single-pane Terminal, dock it into Étage Terminal and restore upper view!
      if (leaves.length === 1 && leaves[0].view === 'terminal') {
        const restoredView = allowedViews.has(prev.lastNonTerminalView)
          ? prev.lastNonTerminalView
          : fallbackTab === 'terminal'
            ? 'docs'
            : fallbackTab;
        const topLeaf = createProjectLeaf(restoredView);
        return {
          ...prev,
          root: topLeaf,
          focusedPaneId: topLeaf.paneId,
          bottomTerminalOpen: true,
        };
      }
      return {
        ...prev,
        bottomTerminalOpen: !prev.bottomTerminalOpen,
      };
    });
  }, [modules.terminal, allowedViews, fallbackTab]);

  const openTerminalWithDraft = useCallback(
    (draft: Omit<TerminalExternalDraft, 'id'>) => {
      if (!modules.terminal) return;
      setTerminalDraft({
        id: `draft-${Date.now().toString(36)}`,
        ...draft,
      });
      setLayout((prev) => {
        const hasUpperTerminal = Boolean(findProjectLeafByView(prev.root, 'terminal'));
        if (hasUpperTerminal) return prev;
        return {
          ...prev,
          bottomTerminalOpen: true,
        };
      });
    },
    [modules.terminal]
  );

  const pickNextSiblingView = useCallback(
    (currentView: ProjectTabMode): ProjectTabMode => {
      const preferredOrder: ProjectTabMode[] = [
        'docs',
        'git',
        'tickets',
        'tasks',
        'linked_notes',
        'terminal',
      ];
      for (const candidate of preferredOrder) {
        if (
          candidate !== currentView &&
          allowedViews.has(candidate) &&
          !visibleUpperViews.has(candidate)
        ) {
          return candidate;
        }
      }
      for (const candidate of preferredOrder) {
        if (candidate !== currentView && allowedViews.has(candidate)) {
          return candidate;
        }
      }
      return currentView;
    },
    [allowedViews, visibleUpperViews]
  );

  const handleSplitPaneFromToolbar = useCallback(
    (paneId: string, direction: ProjectSplitDirection) => {
      setLayout((prev) => {
        if (countProjectLeaves(prev.root) >= MAX_UPPER_PROJECT_PANES) {
          return prev;
        }
        const anchor = findProjectLeafById(prev.root, paneId);
        if (!anchor) return prev;
        const siblingView = pickNextSiblingView(anchor.view);
        const { root: nextRoot, newPaneId } = splitProjectPane(
          prev.root,
          paneId,
          direction,
          siblingView
        );
        return {
          ...prev,
          root: nextRoot,
          focusedPaneId: newPaneId ?? prev.focusedPaneId,
        };
      });
    },
    [pickNextSiblingView]
  );

  useEffect(() => {
    if (initialDocRelPath) {
      setJumpRelPath(initialDocRelPath);
      if (modules.docs) navigateOrSplitView('docs', false);
    }
  }, [initialDocRelPath, modules.docs, navigateOrSplitView]);

  useEffect(() => {
    if (initialTicketId && modules.tickets) {
      navigateOrSplitView('tickets', false);
    }
  }, [initialTicketId, modules.tickets, navigateOrSplitView]);

  useEffect(() => {
    if (!modules.tickets) {
      setActiveTicketsCount(0);
      setLockedTicketsCount(0);
      return;
    }
    let active = true;
    void api
      .ticketsGetBoard(space.id)
      .then((snap) => {
        if (!active) return;
        const inProgCols = new Set(
          snap.config.columns.filter((c) => c.category === 'in_progress').map((c) => c.id)
        );
        const inProg = snap.tickets.filter((t) => inProgCols.has(t.status)).length;
        setActiveTicketsCount(inProg);
        setLockedTicketsCount(snap.stats.lockedCount);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [space.id, modules.tickets, refreshSignal]);

  // Track active background terminal sessions for this project (badge on Terminal tab & Étage button)
  useEffect(() => {
    if (!modules.terminal) {
      setActiveTerminalCount(0);
      return;
    }
    let active = true;
    const refreshCount = () => {
      void api
        .terminalListSessions(selected)
        .then((list) => {
          if (active) {
            setActiveTerminalCount(list.filter((s) => s.alive).length);
          }
        })
        .catch(() => {});
    };
    refreshCount();

    let unlisten: (() => void) | null = null;
    void listen<TerminalSessionsChangedEvent>('nooki:terminal-sessions-changed', (ev) => {
      if (active && ev.payload.space_id === selected) {
        refreshCount();
      }
    })
      .then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [selected, modules.terminal]);

  // Cmd+1..6 contextual project mode switching (Option+Cmd+1..6 splits!) & Ctrl+` Étage Terminal toggle
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === '`') {
        e.preventDefault();
        toggleBottomTerminal();
        return;
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      const split = e.altKey;
      if (e.key === '1' && modules.git) {
        e.preventDefault();
        navigateOrSplitView('git', split);
      } else if (e.key === '2' && modules.docs) {
        e.preventDefault();
        navigateOrSplitView('docs', split);
      } else if (e.key === '3' && modules.tickets) {
        e.preventDefault();
        navigateOrSplitView('tickets', split);
      } else if (e.key === '4' && modules.tasks) {
        e.preventDefault();
        navigateOrSplitView('tasks', split);
      } else if (e.key === '5' && modules.terminal) {
        e.preventDefault();
        navigateOrSplitView('terminal', split);
      } else if (e.key === '6' && modules.grimoires && linkedGrimoire) {
        e.preventDefault();
        navigateOrSplitView('linked_notes', split);
      } else if (e.key === '7' && !isDetached) {
        e.preventDefault();
        navigateOrSplitView('collaboration', split);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isDetached, modules, linkedGrimoire, navigateOrSplitView, toggleBottomTerminal]);

  const handleDetach = async () => {
    try {
      await api.openDetachedSpaceWindow(space.id, activeMode);
    } catch (e) {
      onToast(String(e));
    }
  };

  const renderPaneModule = (view: ProjectTabMode) => {
    if (
      (view === 'git' || view === 'docs' || view === 'terminal') &&
      (!available || (view === 'git' && !gitAvailable) || (view === 'terminal' && managed))
    ) {
      return (
        <div className="m-auto text-center text-sm text-[var(--text-secondary)] p-6">
          {!managed && target && inspection?.id !== selected
            ? 'Vérification du dossier…'
            : !available
              ? 'Dossier indisponible. Choisis une autre cible ou rattache le dossier déplacé.'
              : view === 'terminal'
                ? 'Associe un dossier de travail pour ouvrir le terminal.'
                : 'Ce projet peut fonctionner sans Git. Sélectionne un dépôt pour accéder à cette vue.'}
        </div>
      );
    }

    if (view === 'git' && modules.git && target && gitAvailable) {
      return (
        <GitWorkspace
          key={selected}
          space={target}
          config={config}
          opState={opState}
          refreshSignal={refreshSignal}
          onPatchOp={(_, patch) => onPatchOp(space.id, patch)}
          onOpenDocsDriftSync={(relPaths) => {
            setJumpRelPath(relPaths[0] ?? null);
            if (modules.docs) navigateOrSplitView('docs', false);
            onToast(
              `${relPaths.length} page(s) à actualiser — clique sur « Assistant IA » dans Docs`
            );
          }}
          onConfigChanged={onConfigChanged}
          onToast={onToast}
        />
      );
    }

    if (view === 'docs' && modules.docs && available) {
      return (
        <WorkspaceLayout
          key={selected}
          repos={repos}
          activeRepoId={selected}
          initialRelPath={jumpRelPath}
          embeddedInNooki
          onSwitchRepo={onSwitchRepo}
          onAddLocalRepo={onAddLocalRepo}
          onOpenScanModal={onOpenScanModal}
          onRemoveRepo={onRemoveRepo}
          onOpenSearch={onOpenSearch}
          onOpenSettings={onOpenSettings}
          onReposChanged={onReposChanged}
          onActiveRepoSummaryUpdated={onActiveRepoSummaryUpdated}
        />
      );
    }

    if (view === 'tickets' && modules.tickets) {
      return (
        <TicketsWorkspace
          space={space}
          locale={config.locale}
          bridgeMode={bridgeMode}
          refreshSignal={refreshSignal}
          initialTicketId={initialTicketId}
          onConsumeInitialTicket={onConsumeInitialTicket}
          onOpenTerminal={
            modules.terminal
              ? () => {
                  if (!layout.bottomTerminalOpen && !visibleUpperViews.has('terminal')) {
                    toggleBottomTerminal();
                  }
                }
              : undefined
          }
          onPrepareInTerminal={
            modules.terminal
              ? (draft) => {
                  openTerminalWithDraft(draft);
                }
              : undefined
          }
          onOpenGit={modules.git ? () => navigateOrSplitView('git', false) : undefined}
          onOpenCollaboration={
            !isDetached
              ? (split) => navigateOrSplitView('collaboration', Boolean(split))
              : undefined
          }
          onConfigChanged={onConfigChanged}
          onToast={onToast}
        />
      );
    }

    if (view === 'tasks' && modules.tasks) {
      return (
        <TasksWorkspace
          space={space}
          allSpaces={config.spaces}
          bridgeMode={bridgeMode}
          refreshSignal={refreshSignal}
          onJumpToFile={(_sid, rel) => {
            setSelected(space.id);
            setJumpRelPath(rel);
            if (modules.docs) navigateOrSplitView('docs', false);
          }}
          onToast={onToast}
        />
      );
    }

    if (view === 'terminal' && modules.terminal && available && target && !managed) {
      return (
        <TerminalWorkspace
          key={selected}
          space={target}
          config={config}
          externalDraft={terminalDraft}
          onConsumeExternalDraft={() => setTerminalDraft(null)}
          onConfigChanged={onConfigChanged}
          onToast={onToast}
        />
      );
    }

    if (view === 'linked_notes' && modules.grimoires && linkedGrimoire) {
      return (
        <GrimoireWorkspace
          space={linkedGrimoire}
          allSpaces={config.spaces}
          refreshSignal={refreshSignal}
          onConfigChanged={onConfigChanged}
          onToast={onToast}
        />
      );
    }

    if (view === 'collaboration' && !isDetached) {
      return (
        <CollaborationWorkspace
          projectId={space.id}
          bridgeMode={bridgeMode}
          onOpenTickets={
            modules.tickets ? () => navigateOrSplitView('tickets', false) : undefined
          }
          onToast={onToast}
        />
      );
    }

    return null;
  };

  const LucideIcon = getLucideIconById(space.lucide_icon);
  const bg = space.color || '#7c3aed';
  const fg = getContrastForeground(bg);
  const shortPath = managed ? 'Local' : formatShortPath(target?.path ?? '');
  const isMultiViewActive = upperLeaves.length > 1 || layout.bottomTerminalOpen;

  const getTabButtonClass = (tabView: ProjectTabMode) => {
    const isPrimary = activeMode === tabView;
    const isAlsoVisible =
      !isPrimary &&
      (visibleUpperViews.has(tabView) ||
        (tabView === 'terminal' && layout.bottomTerminalOpen));
    if (isPrimary) {
      return 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs';
    }
    if (isAlsoVisible) {
      return 'bg-[var(--accent-soft)]/70 text-[var(--accent)]';
    }
    return 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]';
  };

  const hasLinkedIntegration = Boolean(linkedSshHost || linkedGrimoire);

  const openViewInDirection = useCallback(
    (targetView: ProjectTabMode, direction: ProjectSplitDirection) => {
      if (!allowedViews.has(targetView)) return;
      setLayout((prev) => {
        const leaves = listProjectLeaves(prev.root);
        const existing = findProjectLeafByView(prev.root, targetView);
        if (existing) {
          return { ...prev, focusedPaneId: existing.paneId };
        }
        if (leaves.length >= MAX_UPPER_PROJECT_PANES) return prev;
        const currentFocus =
          findProjectLeafById(prev.root, prev.focusedPaneId) ?? leaves[0];
        const { root: nextRoot, newPaneId } = splitProjectPane(
          prev.root,
          currentFocus.paneId,
          direction,
          targetView
        );
        return {
          ...prev,
          root: nextRoot,
          focusedPaneId: newPaneId ?? prev.focusedPaneId,
          lastNonTerminalView:
            targetView !== 'terminal' ? targetView : prev.lastNonTerminalView,
        };
      });
    },
    [allowedViews]
  );

  const openTabContextMenu = (
    e: React.MouseEvent,
    tabView: ProjectTabMode,
    tabLabel: string
  ) => {
    const existingLeaf = findProjectLeafByView(layout.root, tabView);
    const isPrimary = activeMode === tabView;
    const canSplitMore =
      upperLeaves.length < MAX_UPPER_PROJECT_PANES && !existingLeaf;
    const isTerminalTab = tabView === 'terminal';

    const items: ContextMenuItem[] = [
      { type: 'label', label: tabLabel },
      ...(!isPrimary
        ? [
            {
              type: 'item' as const,
              id: 'open-view',
              label: `Ouvrir ${tabLabel}`,
              icon: <LayoutGrid className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => navigateOrSplitView(tabView, false),
            },
          ]
        : []),
      ...(canSplitMore
        ? [
            {
              type: 'item' as const,
              id: 'split-right',
              label: 'Scinder à droite',
              icon: <Columns2 className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              hint: '⌥+clic',
              onSelect: () => openViewInDirection(tabView, 'horizontal'),
            },
            {
              type: 'item' as const,
              id: 'split-bottom',
              label: 'Empiler en bas',
              icon: <Rows2 className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => openViewInDirection(tabView, 'vertical'),
            },
          ]
        : []),
      ...(isTerminalTab
        ? [
            {
              type: 'item' as const,
              id: 'toggle-bottom-terminal',
              label: layout.bottomTerminalOpen
                ? "Masquer l'Étage Terminal (bas)"
                : "Ouvrir dans l'Étage Terminal (bas)",
              icon: <PanelBottom className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              shortcut: '⌃`',
              onSelect: toggleBottomTerminal,
            },
          ]
        : []),
      ...(isMultiViewActive
        ? [
            { type: 'separator' as const },
            {
              type: 'item' as const,
              id: 'focus-only',
              label: `Afficher uniquement ${tabLabel}`,
              icon: <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: () => {
                const leaf = createProjectLeaf(tabView);
                setLayout((prev) => ({
                  ...prev,
                  root: leaf,
                  focusedPaneId: leaf.paneId,
                  bottomTerminalOpen: false,
                  lastNonTerminalView:
                    tabView !== 'terminal' ? tabView : prev.lastNonTerminalView,
                }));
              },
            },
          ]
        : []),
      ...(existingLeaf && upperLeaves.length > 1
        ? [
            {
              type: 'item' as const,
              id: 'close-pane',
              label: 'Fermer ce volet',
              icon: <X className="w-3.5 h-3.5" aria-hidden="true" />,
              tone: 'danger' as const,
              onSelect: () => {
                setLayout((prev) => {
                  const pruned = removeProjectPane(prev.root, existingLeaf.paneId);
                  if (!pruned) return prev;
                  const nextLeaves = listProjectLeaves(pruned);
                  return {
                    ...prev,
                    root: pruned,
                    focusedPaneId: nextLeaves[0].paneId,
                  };
                });
              },
            },
          ]
        : []),
      ...(!isDetached
        ? [
            { type: 'separator' as const },
            {
              type: 'item' as const,
              id: 'detach-view',
              label: `Ouvrir ${tabLabel} dans une fenêtre détachée`,
              icon: <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: () => {
                void api
                  .openDetachedSpaceWindow(space.id, tabView)
                  .catch((err) => onToast(String(err)));
              },
            },
          ]
        : []),
    ];

    openContextMenu(e, items, { ariaLabel: `Actions pour l'onglet ${tabLabel}` });
  };

  const openProjectHeaderContextMenu = (e: React.MouseEvent) => {
    const targetPath = !managed ? target?.path : null;
    const presetItems: ContextMenuItem[] = LAYOUT_PRESETS.map((preset) => ({
      type: 'item',
      id: `preset-${preset.id}`,
      label: preset.title,
      onSelect: () =>
        setLayout(
          buildPresetProjectLayout(preset.id, allowedViews, fallbackTab, activeMode)
        ),
    }));

    const items: ContextMenuItem[] = [
      { type: 'label', label: space.name },
      ...(targetPath
        ? [
            {
              type: 'item' as const,
              id: 'copy-path',
              label: 'Copier le chemin du projet',
              icon: <Copy className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => {
                void writeClipboardText(targetPath)
                  .then(() => onToast('Chemin copié'))
                  .catch(() => {});
              },
            },
            {
              type: 'item' as const,
              id: 'reveal-finder',
              label: 'Ouvrir dans le Finder',
              icon: <FolderOpen className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
              onSelect: () => {
                void api.revealInFileManager(targetPath).catch((err) => onToast(String(err)));
              },
            },
            { type: 'separator' as const },
          ]
        : []),
      ...(onRenameSpace
        ? [
            {
              type: 'item' as const,
              id: 'rename-space',
              label: 'Renommer projet / dossier…',
              icon: <Pencil className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: onRenameSpace,
            },
          ]
        : []),
      {
        type: 'item',
        id: 'customize-space',
        label: 'Apparence & icône…',
        icon: <Palette className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: onCustomizeSpace,
      },
      {
        type: 'submenu',
        id: 'layout-presets',
        label: 'Dispositions multi-vues',
        icon: <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />,
        items: presetItems,
      },
      ...(!isDetached
        ? [
            { type: 'separator' as const },
            {
              type: 'item' as const,
              id: 'detach-space',
              label: 'Détacher dans une fenêtre',
              icon: <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: () => void handleDetach(),
            },
          ]
        : []),
    ];

    openContextMenu(e, items, { ariaLabel: `Actions du projet ${space.name}` });
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
      {/* Collision-proof, container-aware 3-column Header */}
      <header
        className="nooki-workspace-header h-[52px] px-3.5 border-b shrink-0 select-none"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Left: Project identity badge + name + optional wide path */}
        <div
          onContextMenu={openProjectHeaderContextMenu}
          className="flex items-center gap-2 min-w-0 overflow-hidden"
        >
          <div
            className="w-6 h-6 rounded-lg flex items-center justify-center text-[10px] font-bold shrink-0"
            style={{ backgroundColor: bg, color: fg }}
          >
            {LucideIcon ? (
              <LucideIcon className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              computeProjectInitials(space.name, config.initials_mode)
            )}
          </div>
          <div className="min-w-0 flex items-center gap-1.5">
            <span
              onDoubleClick={() => onRenameSpace?.()}
              title={
                onRenameSpace
                  ? `${space.name} — double-cliquer pour renommer projet / dossier`
                  : space.name
              }
              className={`font-semibold text-[13.5px] tracking-tight truncate ${
                onRenameSpace ? 'cursor-pointer hover:text-[var(--accent)] transition-colors' : ''
              }`}
            >
              {space.name}
            </span>
            <span
              title={managed ? 'Stockage privé Nooki' : target?.path}
              className="nooki-header-label-wide text-[11px] font-mono text-[var(--text-muted)] truncate"
            >
              {shortPath}
            </span>
          </div>
        </div>

        {/* Center: Adaptive segmented mode switcher (Click = focus/switch, Option+Click = split!) */}
        <nav
          aria-label="Vues du projet"
          className="nooki-header-nav inline-flex items-center p-1 rounded-xl border text-xs justify-self-center gap-0.5"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          {modules.git && (
            <button
              type="button"
              data-active={activeMode === 'git' ? 'true' : undefined}
              aria-pressed={activeMode === 'git' || visibleUpperViews.has('git')}
              aria-label="Git"
              onClick={(e) => navigateOrSplitView('git', e.altKey)}
              onContextMenu={(e) => openTabContextMenu(e, 'git', 'Git')}
              title="Git (⌘1 · ⌥+clic ou clic droit pour scinder)"
              className={`nooki-header-tab nooki-a11y-focus inline-flex items-center py-1 rounded-lg font-medium transition-all cursor-pointer ${getTabButtonClass('git')}`}
            >
              <GitBranch className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="nooki-header-tab-label">Git</span>
            </button>
          )}
          {modules.docs && (
            <button
              type="button"
              data-active={activeMode === 'docs' ? 'true' : undefined}
              aria-pressed={activeMode === 'docs' || visibleUpperViews.has('docs')}
              aria-label="Docs"
              onClick={(e) => navigateOrSplitView('docs', e.altKey)}
              onContextMenu={(e) => openTabContextMenu(e, 'docs', 'Docs')}
              title="Documentation (⌘2 · ⌥+clic ou clic droit pour scinder)"
              className={`nooki-header-tab nooki-a11y-focus inline-flex items-center py-1 rounded-lg font-medium transition-all cursor-pointer ${getTabButtonClass('docs')}`}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="nooki-header-tab-label">Docs</span>
            </button>
          )}
          {modules.tickets && (
            <button
              type="button"
              data-active={activeMode === 'tickets' ? 'true' : undefined}
              aria-pressed={activeMode === 'tickets' || visibleUpperViews.has('tickets')}
              aria-label="Tickets"
              onClick={(e) => navigateOrSplitView('tickets', e.altKey)}
              onContextMenu={(e) => openTabContextMenu(e, 'tickets', 'Tickets')}
              title={
                lockedTicketsCount > 0
                  ? `Tickets Kanban (⌘3) — ${lockedTicketsCount} ticket(s) pris en charge par un agent · ⌥+clic pour scinder`
                  : 'Tickets Kanban (⌘3 · ⌥+clic pour scinder côte à côte)'
              }
              className={`nooki-header-tab nooki-a11y-focus inline-flex items-center py-1 rounded-lg font-medium transition-all cursor-pointer ${getTabButtonClass('tickets')}`}
            >
              <Kanban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="nooki-header-tab-label">Tickets</span>
              {lockedTicketsCount > 0 ? (
                <span
                  aria-label={`${lockedTicketsCount} ticket(s) verrouillé(s) par un agent`}
                  className="w-1.5 h-1.5 rounded-full bg-[var(--status-warning)] animate-pulse shrink-0"
                />
              ) : activeTicketsCount > 0 ? (
                <span className="px-1.5 py-0 rounded-full text-[10px] font-mono bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                  {activeTicketsCount}
                </span>
              ) : null}
            </button>
          )}
          {modules.tasks && (
            <button
              type="button"
              data-active={activeMode === 'tasks' ? 'true' : undefined}
              aria-pressed={activeMode === 'tasks' || visibleUpperViews.has('tasks')}
              aria-label={bridgeMode ? 'Checklists' : 'Tâches'}
              onClick={(e) => navigateOrSplitView('tasks', e.altKey)}
              onContextMenu={(e) =>
                openTabContextMenu(e, 'tasks', bridgeMode ? 'Checklists' : 'Tâches')
              }
              title="Checklists Markdown - [ ] du projet (⌘4 · ⌥+clic ou clic droit pour scinder)"
              className={`nooki-header-tab nooki-a11y-focus inline-flex items-center py-1 rounded-lg font-medium transition-all cursor-pointer ${getTabButtonClass('tasks')}`}
            >
              <CheckSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="nooki-header-tab-label">
                {bridgeMode ? 'Checklists' : 'Tâches'}
              </span>
            </button>
          )}
          {modules.terminal && (
            <button
              type="button"
              data-active={activeMode === 'terminal' ? 'true' : undefined}
              aria-pressed={
                activeMode === 'terminal' ||
                visibleUpperViews.has('terminal') ||
                layout.bottomTerminalOpen
              }
              aria-label="Terminal"
              onClick={(e) => navigateOrSplitView('terminal', e.altKey)}
              onContextMenu={(e) => openTabContextMenu(e, 'terminal', 'Terminal')}
              title={
                activeTerminalCount > 0
                  ? `Terminal (⌘5 · ⌥+clic pour l'Étage Terminal) — ${activeTerminalCount} session(s) active(s)`
                  : 'Terminal (⌘5 · ⌥+clic pour ouvrir en Étage Terminal)'
              }
              className={`nooki-header-tab nooki-a11y-focus inline-flex items-center py-1 rounded-lg font-medium transition-all cursor-pointer ${getTabButtonClass('terminal')}`}
            >
              <TerminalIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="nooki-header-tab-label">Terminal</span>
              {activeTerminalCount > 0 && (
                <span
                  aria-label={`${activeTerminalCount} session(s) active(s)`}
                  className="w-1.5 h-1.5 rounded-full bg-[var(--status-success)] shrink-0"
                />
              )}
            </button>
          )}
          {modules.grimoires && linkedGrimoire && (
            <button
              type="button"
              data-active={activeMode === 'linked_notes' ? 'true' : undefined}
              aria-pressed={
                activeMode === 'linked_notes' || visibleUpperViews.has('linked_notes')
              }
              aria-label={linkedGrimoire.name}
              onClick={(e) => navigateOrSplitView('linked_notes', e.altKey)}
              onContextMenu={(e) => openTabContextMenu(e, 'linked_notes', linkedGrimoire.name)}
              title={`Grimoire privé lié : ${linkedGrimoire.name} (⌘6 · ⌥+clic ou clic droit pour scinder)`}
              className={`nooki-header-tab nooki-a11y-focus inline-flex items-center py-1 rounded-lg font-medium transition-all cursor-pointer ${getTabButtonClass('linked_notes')}`}
            >
              <NotebookPen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="nooki-header-tab-label max-w-[100px] truncate">
                {linkedGrimoire.name}
              </span>
            </button>
          )}
          {!isDetached && (
            <button
              type="button"
              data-active={activeMode === 'collaboration' ? 'true' : undefined}
              aria-pressed={
                activeMode === 'collaboration' || visibleUpperViews.has('collaboration')
              }
              aria-label="Équipe"
              onClick={(e) => navigateOrSplitView('collaboration', e.altKey)}
              onContextMenu={(e) => openTabContextMenu(e, 'collaboration', 'Équipe')}
              title="Équipe, Portail client & Synchronisation (⌘7 · ⌥+clic ou clic droit pour scinder)"
              className={`nooki-header-tab nooki-a11y-focus inline-flex items-center py-1 rounded-lg font-medium transition-all cursor-pointer ${getTabButtonClass('collaboration')}`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="nooki-header-tab-label">Équipe</span>
            </button>
          )}
        </nav>

        {/* Right: Focused primary controls + overflow menu for secondary project actions */}
        <div
          ref={linkMenuRef}
          role="toolbar"
          aria-label="Outils du projet"
          className="flex items-center justify-end gap-1 shrink-0 relative justify-self-end"
        >
          {/* 1-click Étage Terminal toggle */}
          {modules.terminal && (
            <button
              type="button"
              aria-pressed={layout.bottomTerminalOpen}
              onClick={toggleBottomTerminal}
              title="Afficher / masquer l'Étage Terminal en bas du projet (⌃`)"
              aria-label="Afficher ou masquer l'Étage Terminal"
              className={`nooki-a11y-focus min-w-8 h-8 inline-flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs transition-colors cursor-pointer ${
                layout.bottomTerminalOpen
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <PanelBottom className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="nooki-header-label-wide">Étage</span>
            </button>
          )}

          {/* 1-click Multi-View Layout Presets Menu */}
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={layoutMenuOpen}
            onClick={() => {
              setActionsMenuOpen(false);
              setActionsSubView('root');
              setLayoutMenuOpen((v) => !v);
            }}
            title="Dispositions multi-vues (mélanger Docs, Git, Tickets et Étage Terminal)"
            aria-label="Dispositions multi-vues"
            className={`nooki-a11y-focus min-w-8 h-8 inline-flex items-center justify-center gap-1.5 px-2 rounded-lg text-xs transition-colors cursor-pointer ${
              isMultiViewActive || layoutMenuOpen
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="nooki-header-label-md">Vues</span>
          </button>

          {layoutMenuOpen && (
            <div
              role="menu"
              aria-label="Dispositions multi-vues du projet"
              className="absolute right-0 top-10 z-40 w-80 rounded-2xl border p-2 shadow-2xl text-xs flex flex-col gap-1"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div className="px-2 py-1 flex items-center justify-between">
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Composer l&apos;affichage du projet
                </span>
                <span className="text-[10px] font-mono text-[var(--accent)]">⌥+clic onglet</span>
              </div>

              {LAYOUT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setLayout(
                      buildPresetProjectLayout(
                        preset.id,
                        allowedViews,
                        fallbackTab,
                        activeMode
                      )
                    );
                    setLayoutMenuOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer flex flex-col gap-0.5"
                >
                  <span className="font-semibold text-[var(--text-primary)]">{preset.title}</span>
                  <span className="text-[11px] text-[var(--text-muted)]">{preset.desc}</span>
                </button>
              ))}

              {upperLeaves.length < MAX_UPPER_PROJECT_PANES && availableViewOptions.length > 1 && (
                <>
                  <div
                    className="my-1 h-px"
                    style={{ backgroundColor: 'var(--border-subtle)' }}
                    aria-hidden="true"
                  />
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        handleSplitPaneFromToolbar(focusedLeaf.paneId, 'horizontal');
                        setLayoutMenuOpen(false);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border hover:bg-[var(--bg-elevated)] inline-flex items-center justify-center gap-1.5 font-medium cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Columns2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Scinder à droite</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        handleSplitPaneFromToolbar(focusedLeaf.paneId, 'vertical');
                        setLayoutMenuOpen(false);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border hover:bg-[var(--bg-elevated)] inline-flex items-center justify-center gap-1.5 font-medium cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Rows2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Empiler en bas</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Overflow menu consolidating secondary project actions (SSH, Grimoire, Rename, Appearance, Detach) */}
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={actionsMenuOpen}
            aria-label="Plus d'actions du projet"
            title="Actions du projet (SSH, Grimoire, apparence, renommer, détacher)"
            onClick={() => {
              setLayoutMenuOpen(false);
              setActionsSubView('root');
              setActionsMenuOpen((v) => !v);
            }}
            className={`nooki-a11y-focus relative w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
              actionsMenuOpen
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]'
            }`}
          >
            <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
            {hasLinkedIntegration && !actionsMenuOpen && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[var(--accent)]"
              />
            )}
          </button>

          {actionsMenuOpen && (
            <div
              role="menu"
              aria-label="Actions du projet"
              className="absolute right-0 top-10 z-40 w-64 rounded-2xl border p-1.5 shadow-2xl text-xs flex flex-col gap-0.5"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              {actionsSubView === 'root' && (
                <>
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Actions du projet
                  </div>

                  {modules.ssh && sshHosts.length > 0 && !isDetached && (
                    <>
                      {linkedSshHost && onOpenLinkedSsh ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setActionsMenuOpen(false);
                              onOpenLinkedSsh(linkedSshHost.id, linkedSsh?.remote_path ?? null);
                            }}
                            className="flex-1 min-w-0 text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] inline-flex items-center gap-2 cursor-pointer"
                          >
                            <Server
                              className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]"
                              aria-hidden="true"
                            />
                            <span className="truncate font-medium text-[var(--accent)]">
                              SSH · {linkedSshHost.name}
                            </span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => setActionsSubView('ssh')}
                            className="px-2 py-1.5 rounded-lg text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer shrink-0"
                          >
                            Modifier
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => setActionsSubView('ssh')}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2 min-w-0">
                            <Server
                              className="w-3.5 h-3.5 shrink-0 text-[var(--text-secondary)]"
                              aria-hidden="true"
                            />
                            <span className="truncate">Lier un serveur SSH</span>
                          </span>
                          <ChevronRight
                            className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]"
                            aria-hidden="true"
                          />
                        </button>
                      )}
                    </>
                  )}

                  {modules.grimoires && grimoires.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setActionsSubView('grimoire')}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <Link2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            linkedGrimoire ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {linkedGrimoire
                            ? `Grimoire · ${linkedGrimoire.name}`
                            : 'Associer un Grimoire'}
                        </span>
                      </span>
                      <ChevronRight
                        className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]"
                        aria-hidden="true"
                      />
                    </button>
                  )}

                  {((modules.ssh && sshHosts.length > 0 && !isDetached) ||
                    (modules.grimoires && grimoires.length > 0)) && (
                    <div
                      className="my-1 h-px"
                      style={{ backgroundColor: 'var(--border-subtle)' }}
                      aria-hidden="true"
                    />
                  )}

                  {onRenameSpace && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionsMenuOpen(false);
                        onRenameSpace();
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Pencil
                        className="w-3.5 h-3.5 shrink-0 text-[var(--text-secondary)]"
                        aria-hidden="true"
                      />
                      <span>Renommer projet / dossier</span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActionsMenuOpen(false);
                      onCustomizeSpace();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Palette
                      className="w-3.5 h-3.5 shrink-0 text-[var(--text-secondary)]"
                      aria-hidden="true"
                    />
                    <span>Personnaliser couleur &amp; icône</span>
                  </button>

                  {!isDetached && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActionsMenuOpen(false);
                        void handleDetach();
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] inline-flex items-center gap-2 cursor-pointer"
                    >
                      <ExternalLink
                        className="w-3.5 h-3.5 shrink-0 text-[var(--text-secondary)]"
                        aria-hidden="true"
                      />
                      <span>Détacher dans une fenêtre</span>
                    </button>
                  )}
                </>
              )}

              {actionsSubView === 'ssh' && (
                <div className="flex flex-col gap-1.5 p-0.5">
                  <button
                    type="button"
                    onClick={() => setActionsSubView('root')}
                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer self-start"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Serveur SSH lié</span>
                  </button>
                  <input
                    type="text"
                    value={sshPathDraft}
                    onChange={(e) => setSshPathDraft(e.target.value)}
                    placeholder="Dossier distant (ex: /var/www/app)"
                    className="px-2.5 py-1.5 rounded-lg border font-mono text-[11px] bg-[var(--bg-elevated)] outline-none"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={async () => {
                      await api.sshSetProjectLink(space.id, null, null);
                      setActionsMenuOpen(false);
                      setActionsSubView('root');
                      onConfigChanged();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer flex items-center justify-between"
                  >
                    <span>Aucun</span>
                    {!linkedSshHost && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                  </button>
                  {sshHosts.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      role="menuitem"
                      onClick={async () => {
                        await api.sshSetProjectLink(space.id, h.id, sshPathDraft.trim() || null);
                        setActionsMenuOpen(false);
                        setActionsSubView('root');
                        onConfigChanged();
                        onToast(`Serveur « ${h.name} » lié à ${space.name}`);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] cursor-pointer flex items-center justify-between gap-2"
                    >
                      <span className="truncate">{h.name}</span>
                      {linkedSshHost?.id === h.id && (
                        <Check className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                      )}
                    </button>
                  ))}
                </div>
              )}

              {actionsSubView === 'grimoire' && (
                <div className="flex flex-col gap-0.5 p-0.5">
                  <button
                    type="button"
                    onClick={() => setActionsSubView('root')}
                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer self-start"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Grimoire privé associé</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={async () => {
                      await api.setProjectLinkedGrimoire(space.id, null);
                      setActionsMenuOpen(false);
                      setActionsSubView('root');
                      onConfigChanged();
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] cursor-pointer flex items-center justify-between"
                  >
                    <span>Aucun</span>
                    {!linkedGrimoire && <Check className="w-3.5 h-3.5 text-[var(--accent)]" />}
                  </button>
                  {grimoires.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      role="menuitem"
                      onClick={async () => {
                        await api.setProjectLinkedGrimoire(space.id, g.id);
                        setActionsMenuOpen(false);
                        setActionsSubView('root');
                        onConfigChanged();
                        onToast(`Grimoire « ${g.name} » associé à ${space.name}`);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] cursor-pointer flex items-center justify-between gap-2"
                    >
                      <span className="truncate">
                        {g.emoji || '📓'} {g.name}
                      </span>
                      {linkedGrimoire?.id === g.id && (
                        <Check className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      <ProjectRoots
        project={space}
        roots={projectRootsLayout?.roots ?? []}
        managed={!!projectRootsLayout?.managed}
        selected={selected}
        readOnly={!!isDetached}
        onSelect={(id) => {
          setJumpRelPath(null);
          setSelected(id);
        }}
        onChanged={onConfigChanged}
        onToast={onToast}
      />

      {/* Active Multi-View Body + Optional Resizable Bottom Étage Terminal */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
              Chargement du module…
            </div>
          }
        >
          <ProjectSplitCanvas
            root={layout.root}
            focusedPaneId={focusedLeaf.paneId}
            availableViews={availableViewOptions}
            bottomTerminalOpen={layout.bottomTerminalOpen && modules.terminal}
            bottomTerminalRatio={layout.bottomTerminalRatio}
            renderView={(view) => renderPaneModule(view)}
            renderBottomTerminal={() =>
              available && target && !managed ? (
                <TerminalWorkspace
                  key={selected}
                  space={target}
                  config={config}
                  isBottomDock
                  externalDraft={terminalDraft}
                  onConsumeExternalDraft={() => setTerminalDraft(null)}
                  onCloseDock={() =>
                    setLayout((prev) => ({ ...prev, bottomTerminalOpen: false }))
                  }
                  onConfigChanged={onConfigChanged}
                  onToast={onToast}
                />
              ) : (
                <div className="flex-1 flex items-center justify-between px-4 py-3 text-xs text-[var(--text-secondary)]">
                  <span>Associe un dossier de travail pour ouvrir le terminal.</span>
                  <button
                    type="button"
                    onClick={() =>
                      setLayout((prev) => ({ ...prev, bottomTerminalOpen: false }))
                    }
                    className="px-2.5 py-1 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    Fermer l&apos;étage
                  </button>
                </div>
              )
            }
            onFocusPane={(paneId) =>
              setLayout((prev) => ({ ...prev, focusedPaneId: paneId }))
            }
            onChangePaneView={(paneId, nextView) =>
              setLayout((prev) => ({
                ...prev,
                root: replaceProjectPaneView(prev.root, paneId, nextView),
                focusedPaneId: paneId,
                lastNonTerminalView:
                  nextView !== 'terminal' ? nextView : prev.lastNonTerminalView,
              }))
            }
            onSplitPane={handleSplitPaneFromToolbar}
            onMaximizePane={(paneId) =>
              setLayout((prev) => {
                const targetLeaf = findProjectLeafById(prev.root, paneId);
                if (!targetLeaf) return prev;
                const single = createProjectLeaf(targetLeaf.view);
                return {
                  ...prev,
                  root: single,
                  focusedPaneId: single.paneId,
                };
              })
            }
            onClosePane={(paneId) =>
              setLayout((prev) => {
                const pruned = removeProjectPane(prev.root, paneId);
                if (!pruned) return prev;
                const leaves = listProjectLeaves(pruned);
                const nextFocus = leaves.some((l) => l.paneId === prev.focusedPaneId)
                  ? prev.focusedPaneId
                  : leaves[0].paneId;
                return {
                  ...prev,
                  root: pruned,
                  focusedPaneId: nextFocus,
                };
              })
            }
            onResizeSplit={(splitId, ratio) =>
              setLayout((prev) => ({
                ...prev,
                root: updateProjectSplitRatio(prev.root, splitId, ratio),
              }))
            }
            onResizeBottomTerminal={(ratio) =>
              setLayout((prev) => ({
                ...prev,
                bottomTerminalRatio: clampBottomTerminalRatio(ratio),
              }))
            }
          />
        </Suspense>
      </div>
    </div>
  );
}
