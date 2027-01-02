import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookPlus, FolderPlus, Globe, Sparkles } from 'lucide-react';
import { FirstProject, type ProjectAction } from '@/components/git/FirstProject';
import { AddProjectModal } from '@/components/git/AddProjectModal';
import { ProjectAppearanceModal } from '@/components/git/ProjectAppearanceModal';
import { ScanFolderModal } from '@/components/modals/ScanFolderModal';
import { SettingsModal } from '@/components/modals/SettingsModal';
import { AddGrimoireModal } from '@/components/notes/AddGrimoireModal';
import { ProjectWorkspace } from '@/components/project/ProjectWorkspace';
import { startBackgroundSync } from '@/components/collaboration/sync';
import { CreateGroupFromDropModal } from '@/components/projects/CreateGroupFromDropModal';
import {
  ProjectsHubView,
  type MoveProjectDropInput,
} from '@/components/projects/ProjectsHubView';
import type { PendingSanctuaryProjectDrop } from '@/components/sanctuary/SanctuaryView';
import { NookiRail, type ActiveNavTarget } from '@/components/shell/NookiRail';
import { OnboardingModal } from '@/components/shell/OnboardingModal';
import { RenameSpaceModal } from '@/components/shell/RenameSpaceModal';
import { UniversalCommandPalette } from '@/components/shell/UniversalCommandPalette';
import { UpdateBanner } from '@/components/shell/UpdateBanner';
import { AppIconProvider, NookiIcon } from '@/context/AppIconContext';
import { AppearanceProvider, useAppearance } from '@/context/AppearanceContext';
import { DragDropProvider } from '@/context/DragDropContext';
import { ModulesProvider } from '@/context/ModulesContext';
import { useAppUpdater } from '@/hooks/useAppUpdater';
import { useNookiSync } from '@/hooks/useNookiSync';
import { useVaultAutoSync } from '@/hooks/useVaultAutoSync';
import { I18nProvider } from '@/i18n';
import { api, pickDirectory } from '@/lib/tauri';
import type {
  AppIconId,
  DumpEntry,
  NookiConfig,
  ProjectOpState,
  RepoSummary,
  SpaceEntry,
  ThemeMode,
  UniversalSearchHit,
} from '@/types';

const SanctuaryView = lazy(() =>
  import('@/components/sanctuary/SanctuaryView').then((m) => ({ default: m.SanctuaryView }))
);
const TasksWorkspace = lazy(() =>
  import('@/components/tasks/TasksWorkspace').then((m) => ({ default: m.TasksWorkspace }))
);
const GrimoireWorkspace = lazy(() =>
  import('@/components/notes/GrimoireWorkspace').then((m) => ({ default: m.GrimoireWorkspace }))
);
const ForgeWorkspace = lazy(() =>
  import('@/components/forge/ForgeWorkspace').then((m) => ({ default: m.ForgeWorkspace }))
);
const SshWorkspace = lazy(() =>
  import('@/components/ssh/SshWorkspace').then((m) => ({ default: m.SshWorkspace }))
);

const DEFAULT_CONFIG: NookiConfig = {
  spaces: [],
  active_space_id: null,
  sanctuary_space_id: null,
  project_groups: [],
  project_sort_mode: 'manual',
  project_rail_grouped: true,
  rail_width: 72,
  modules: {
    git: true,
    docs: true,
    ai_harness: true,
    grimoires: true,
    sanctuary: true,
    tickets: true,
    tasks: true,
    forge: true,
    terminal: true,
    ssh: true,
    onboarding_completed: true,
    active_profile: 'full',
  },
  theme: 'system',
  app_icon: 'dynamic',
  theme_preset: 'nooki',
  reading_font: 'sans',
  reading_font_size: 15,
  locale: 'fr',
  ui_bridge_mode: true,
  initials_mode: 'smart',
  close_to_tray: true,
  default_clone_dir: '',
  gitnook: {
    url: '',
    token: '',
    username: '',
    ssh_host: '',
    ssh_port: 2222,
  },
  github: {
    username: '',
    token: '',
  },
  ai: {
    provider: 'agy',
    model: '',
    fast_model: '',
    reasoning_model: '',
    api_key: '',
    base_url: 'http://localhost:11434/v1',
    idle_timeout_secs: 45,
    hard_timeout_secs: 300,
    max_turns: 4,
    concurrency: 3,
    commit_language: 'fr',
    preview_before_commit: false,
  },
  mcp: {
    expose_notes: false,
  },
  terminal: {
    shell: '',
    font_size: 13,
    theme_mode: 'auto',
    confirm_multiline_paste: true,
  },
  ssh: {
    default_view: 'columns',
    show_hidden_files: false,
    sync_terminal_cwd: false,
    confirm_delete: true,
    hosts: [],
  },
  migration: null,
};

const EMPTY_OP: ProjectOpState = {
  committing: false,
  pushing: false,
  pulling: false,
  fetching: false,
};

function pickInitialTarget(cfg: NookiConfig): ActiveNavTarget {
  if (cfg.active_space_id) {
    const found = cfg.spaces.find((s) => s.id === cfg.active_space_id);
    if (found) {
      if (found.kind === 'sanctuary' && cfg.modules.sanctuary) return { kind: 'sanctuary' };
      if (found.kind === 'grimoire' && cfg.modules.grimoires) {
        return { kind: 'space', spaceId: found.id };
      }
      if (found.kind === 'project' && (cfg.modules.git || cfg.modules.docs || cfg.modules.tickets || cfg.modules.tasks || cfg.modules.terminal)) {
        return { kind: 'space', spaceId: found.id };
      }
    }
  }
  const firstProject = cfg.spaces.find((s) => s.kind === 'project');
  if (firstProject && (cfg.modules.git || cfg.modules.docs || cfg.modules.tickets || cfg.modules.tasks || cfg.modules.terminal)) {
    return { kind: 'space', spaceId: firstProject.id };
  }
  const firstGrimoire = cfg.spaces.find((s) => s.kind === 'grimoire');
  if (firstGrimoire && cfg.modules.grimoires) {
    return { kind: 'space', spaceId: firstGrimoire.id };
  }
  if (cfg.modules.sanctuary) return { kind: 'sanctuary' };
  if (cfg.modules.tasks) return { kind: 'tasks' };
  if (cfg.modules.forge) return { kind: 'forge' };
  if (cfg.modules.ssh) return { kind: 'ssh' };
  return { kind: 'sanctuary' };
}

function AppearanceSyncedAppIconProvider({
  iconId,
  syncDock = true,
  children,
}: {
  iconId?: AppIconId;
  syncDock?: boolean;
  children: React.ReactNode;
}) {
  const { effectiveTheme } = useAppearance();
  return (
    <AppIconProvider iconId={iconId} theme={effectiveTheme} syncDock={syncDock}>
      {children}
    </AppIconProvider>
  );
}

export function App() {
  useEffect(startBackgroundSync,[]);
  const [config, setConfig] = useState<NookiConfig>(DEFAULT_CONFIG);
  const [repos, setRepos] = useState<RepoSummary[]>([]);
  const [spaceIcons, setSpaceIcons] = useState<Record<string, string>>({});
  const [openDumpCount, setOpenDumpCount] = useState(0);
  const [openTasksCount, setOpenTasksCount] = useState(0);
  const [loading, setLoading] = useState(true);

  const [activeTarget, setActiveTarget] = useState<ActiveNavTarget>({ kind: 'sanctuary' });
  const [jumpRelPath, setJumpRelPath] = useState<string | null>(null);
  const [jumpTicketId, setJumpTicketId] = useState<string | null>(null);
  const [sshJumpTarget, setSshJumpTarget] = useState<{ hostId: string; remotePath: string | null } | null>(null);
  const [opsBySpace, setOpsBySpace] = useState<Record<string, ProjectOpState>>({});
  const [refreshSignal, setRefreshSignal] = useState(0);

  // Modals & Drag-and-Drop Flows
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [firstProject, setFirstProject] = useState(false);
  const [initialProject, setInitialProject] = useState<ProjectAction>('local');
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [addGrimoireOpen, setAddGrimoireOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [appearanceSpaceId, setAppearanceSpaceId] = useState<string | null>(null);
  const [renameSpaceId, setRenameSpaceId] = useState<string | null>(null);
  const [pendingGroupProjectIds, setPendingGroupProjectIds] = useState<string[] | null>(null);
  const [pendingDumpProjectDrop, setPendingDumpProjectDrop] =
    useState<PendingSanctuaryProjectDrop | null>(null);
  const previousNonProjectsTargetRef = useRef<ActiveNavTarget>({ kind: 'sanctuary' });

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => {
    document.documentElement.lang = config.locale;
  }, [config.locale]);

  // Safe background vault auto-sync strictly on Grimoire/Sanctuary spaces (main window only)
  useVaultAutoSync(config.spaces, true);

  // GitHub Releases signed auto-updater
  const updater = useAppUpdater(true);

  const refreshBadges = useCallback(async (cfg?: NookiConfig) => {
    const activeCfg = cfg ?? config;
    try {
      const [dumps, tasks] = await Promise.all([
        activeCfg.modules.sanctuary ? api.listDumpEntries().catch(() => []) : Promise.resolve([]),
        activeCfg.modules.tasks ? api.listAllTasks().catch(() => []) : Promise.resolve([]),
      ]);
      setOpenDumpCount(dumps.filter((d) => d.status === 'open').length);
      setOpenTasksCount(tasks.filter((t) => !t.completed).length);
    } catch {
      // non-fatal badge refresh
    }
  }, [config]);

  const refreshAll = useCallback(
    async (selectTarget?: ActiveNavTarget) => {
      try {
        const [cfg, list, icons] = await Promise.all([
          api.getNookiConfig(),
          api.listRepos(),
          api.getSpaceIcons().catch(() => ({})),
        ]);
        setConfig(cfg);
        setRepos(list);
        setSpaceIcons(icons);
        if (selectTarget) {
          setActiveTarget(selectTarget);
        }
        void refreshBadges(cfg);
      } catch (e) {
        showToast(String(e));
      }
    },
    [refreshBadges, showToast]
  );

  // Initial load
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      api.getNookiConfig(),
      api.listRepos(),
      api.getSpaceIcons().catch(() => ({})),
    ])
      .then(([cfg, list, icons]) => {
        if (cancelled) return;
        setConfig(cfg);
        setRepos(list);
        setSpaceIcons(icons);
        setActiveTarget(pickInitialTarget(cfg));
        void refreshBadges(cfg);
      })
      .catch((e) => {
        if (!cancelled) showToast(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patchOp = useCallback((spaceId: string, patch: Partial<ProjectOpState>) => {
    setOpsBySpace((prev) => ({
      ...prev,
      [spaceId]: { ...(prev[spaceId] ?? EMPTY_OP), ...patch },
    }));
  }, []);

  // Tray quick actions (execute on active project)
  const activeSpace = useMemo(
    () =>
      activeTarget.kind === 'space'
        ? (config.spaces.find((s) => s.id === activeTarget.spaceId) ?? null)
        : null,
    [activeTarget, config.spaces]
  );

  const handleTrayAiCommit = useCallback(async () => {
    const project =
      activeSpace?.kind === 'project'
        ? activeSpace
        : config.spaces.find((s) => s.kind === 'project');
    if (!project) {
      showToast('Aucun projet Git actif pour AI Commit');
      return;
    }
    if (config.project_layouts?.[project.id]?.roots.length) {
      showToast('Plusieurs dossiers associés. Choisis la cible dans la vue Git avant le commit.');
      return;
    }
    patchOp(project.id, { committing: true, badge: undefined });
    try {
      const res = await api.aiCommitNow(project.id);
      patchOp(project.id, { committing: false, badge: 'done' });
      showToast(`${project.name} : ${res.commits.length} commit(s) IA créés ✨`);
      setRefreshSignal((n) => n + 1);
    } catch (e) {
      patchOp(project.id, { committing: false, badge: 'error' });
      showToast(String(e));
    }
  }, [activeSpace, config.spaces, config.project_layouts, patchOp, showToast]);

  const handleTrayPush = useCallback(async () => {
    const project =
      activeSpace?.kind === 'project'
        ? activeSpace
        : config.spaces.find((s) => s.kind === 'project');
    if (!project) {
      showToast('Aucun projet Git actif pour Push');
      return;
    }
    if (config.project_layouts?.[project.id]?.roots.length) {
      showToast('Plusieurs dossiers associés. Choisis la cible dans la vue Git avant le push.');
      return;
    }
    patchOp(project.id, { pushing: true, badge: undefined });
    try {
      const res = await api.gitPushProject(project.push_target || '__all__', false, project.id);
      const allOk = res.results.length > 0 && res.results.every((r) => r.ok);
      patchOp(project.id, { pushing: false, badge: allOk ? 'done' : 'error' });
      showToast(allOk ? `${project.name} poussé ✨` : `Erreur push sur ${project.name}`);
      setRefreshSignal((n) => n + 1);
    } catch (e) {
      patchOp(project.id, { pushing: false, badge: 'error' });
      showToast(String(e));
    }
  }, [activeSpace, config.spaces, config.project_layouts, patchOp, showToast]);

  // Cross-window Tauri event bus
  useNookiSync({
    onConfigUpdated: (cfg) => {
      setConfig(cfg);
      void api.listRepos().then(setRepos).catch(() => {});
      void api.getSpaceIcons().then(setSpaceIcons).catch(() => {});
    },
    onDumpUpdated: () => {
      setRefreshSignal((n) => n + 1);
      void refreshBadges();
    },
    onTasksUpdated: () => {
      setRefreshSignal((n) => n + 1);
      void refreshBadges();
    },
    onTicketsUpdated: () => {
      setRefreshSignal((n) => n + 1);
    },
    onGitStatusChanged: () => {
      setRefreshSignal((n) => n + 1);
      void api.listRepos().then(setRepos).catch(() => {});
    },
    onSpaceFsChanged: () => {
      setRefreshSignal((n) => n + 1);
      void refreshBadges();
    },
    onTrayAiCommit: () => void handleTrayAiCommit(),
    onTrayPush: () => void handleTrayPush(),
    onTrayCheckUpdates: () => {
      setSettingsOpen(true);
      void updater.checkForUpdates(false);
    },
  });

  // Track last non-projects target so ⌘P can toggle back cleanly
  useEffect(() => {
    if (activeTarget.kind !== 'projects') {
      previousNonProjectsTargetRef.current = activeTarget;
    }
  }, [activeTarget]);

  const toggleProjectsHub = useCallback(() => {
    setActiveTarget((prev) =>
      prev.kind === 'projects' ? previousNonProjectsTargetRef.current : { kind: 'projects' }
    );
  }, []);

  // Global Cmd+K universal palette, Cmd+P Mes Projets hub & Cmd+\ sidebar width toggle
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        // When focus is inside the integrated terminal, Cmd+K clears the terminal instead
        if (document.activeElement?.closest('.nooki-xterm-host')) return;
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (key === 'p' && !e.shiftKey) {
        e.preventDefault();
        setPaletteOpen(false);
        toggleProjectsHub();
      } else if (e.key === '\\') {
        e.preventDefault();
        const nextWidth = (config.rail_width ?? 72) > 120 ? 72 : 248;
        void api
          .setRailWidth(nextWidth)
          .then(setConfig)
          .catch((err) => showToast(String(err)));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [config.rail_width, showToast, toggleProjectsHub]);

  const repoSummaryMap = useMemo(() => {
    const map = new Map<string, RepoSummary>();
    for (const r of repos) map.set(r.id, r);
    return map;
  }, [repos]);

  const selectSpace = useCallback((spaceId: string, relPath: string | null = null) => {
    setJumpRelPath(relPath);
    setJumpTicketId(null);
    setActiveTarget({ kind: 'space', spaceId });
    void api.setActiveSpace(spaceId).catch(() => {});
    void api.watchSpace(spaceId).catch(() => {});
  }, []);

  const handleSelectTarget = useCallback(
    (target: ActiveNavTarget) => {
      setJumpRelPath(null);
      setJumpTicketId(null);
      setActiveTarget(target);
      if (target.kind === 'space') {
        void api.setActiveSpace(target.spaceId).catch(() => {});
        void api.watchSpace(target.spaceId).catch(() => {});
      } else if (target.kind === 'sanctuary' && config.sanctuary_space_id) {
        void api.watchSpace(config.sanctuary_space_id).catch(() => {});
      }
    },
    [config.sanctuary_space_id]
  );

  const handleRemoveSpace = useCallback(
    async (spaceId: string) => {
      try {
        const updated = await api.removeRepo(spaceId);
        setConfig(updated);
        const list = await api.listRepos();
        setRepos(list);
        if (activeTarget.kind === 'space' && activeTarget.spaceId === spaceId) {
          setActiveTarget(pickInitialTarget(updated));
        }
        showToast('Espace retiré de Nooki (fichiers conservés sur le disque)');
      } catch (e) {
        showToast(String(e));
      }
    },
    [activeTarget, showToast]
  );

  const handleCycleTheme = useCallback(async () => {
    const order: ThemeMode[] = ['system', 'dark', 'light'];
    const next = order[(order.indexOf(config.theme) + 1) % order.length];
    try {
      const saved = await api.saveNookiConfig({ ...config, theme: next });
      setConfig(saved);
    } catch (e) {
      showToast(String(e));
    }
  }, [config, showToast]);

  const handleSaveConfig = useCallback(
    async (next: NookiConfig) => {
      const saved = await api.saveNookiConfig(next);
      setConfig(saved);
      await refreshAll();
      showToast('Paramètres Nooki enregistrés ✨');
    },
    [refreshAll, showToast]
  );

  const handleAddLocalQuick = useCallback(async () => {
    try {
      const dir = await pickDirectory('Nooki — Sélectionner un projet');
      if (!dir) return;
      const summary = await api.addLocalRepo(dir);
      await refreshAll({ kind: 'space', spaceId: summary.id });
    } catch (e) {
      showToast(String(e));
    }
  }, [refreshAll, showToast]);

  const handlePaletteHit = useCallback(
    (hit: UniversalSearchHit) => {
      if (hit.kind === 'dump' || hit.space_kind === 'sanctuary') {
        setActiveTarget({ kind: 'sanctuary' });
      } else if (hit.kind === 'ticket') {
        setJumpRelPath(null);
        setJumpTicketId(hit.rel_path);
        setActiveTarget({ kind: 'space', spaceId: hit.space_id });
        void api.setActiveSpace(hit.space_id).catch(() => {});
        void api.watchSpace(hit.space_id).catch(() => {});
      } else {
        selectSpace(hit.space_id, hit.rel_path);
      }
    },
    [selectSpace]
  );

  const appearanceSpace = useMemo(
    () => config.spaces.find((s) => s.id === appearanceSpaceId) ?? null,
    [config.spaces, appearanceSpaceId]
  );

  const renameSpace = useMemo(
    () => config.spaces.find((s) => s.id === renameSpaceId) ?? null,
    [config.spaces, renameSpaceId]
  );

  const projectSpaces = useMemo(
    () => config.spaces.filter((s) => s.kind === 'project'),
    [config.spaces]
  );

  const pendingGroupProjects = useMemo(() => {
    if (!pendingGroupProjectIds) return [];
    const idSet = new Set(pendingGroupProjectIds);
    return projectSpaces.filter((p) => idSet.has(p.id));
  }, [pendingGroupProjectIds, projectSpaces]);

  const runConfigMutation = useCallback(
    async (fn: () => Promise<NookiConfig>, toastMsg?: string) => {
      try {
        const updated = await fn();
        setConfig(updated);
        if (toastMsg) showToast(toastMsg);
      } catch (e) {
        showToast(String(e));
      }
    },
    [showToast]
  );

  const handleMoveProjectDrop = useCallback(
    async (params: MoveProjectDropInput) => {
      await runConfigMutation(
        () =>
          api.moveProjectDrop({
            spaceId: params.spaceId,
            updateGroup: params.updateGroup,
            targetGroupId: params.targetGroupId,
            pinned: params.pinned,
            orderedIds: params.orderedIds,
          }),
        params.toastMessage
      );
    },
    [runConfigMutation]
  );

  const handleDropDumpOnSpace = useCallback(
    async (entry: DumpEntry, targetSpace: SpaceEntry) => {
      if (targetSpace.kind === 'grimoire') {
        try {
          const title = entry.content.split('\n')[0].slice(0, 56).trim() || undefined;
          await api.moveDumpEntryToGrimoire({
            entryFilePath: entry.filePath,
            targetGrimoireId: targetSpace.id,
            mode: 'new_note',
            newNoteTitle: title,
          });
          setRefreshSignal((n) => n + 1);
          void refreshBadges();
          showToast(`Pensée rangée dans « ${targetSpace.name} » ✨`);
        } catch (e) {
          showToast(String(e));
        }
        return;
      }

      if (targetSpace.kind === 'project') {
        setPendingDumpProjectDrop({ entry, projectId: targetSpace.id });
        setActiveTarget({ kind: 'sanctuary' });
      }
    },
    [refreshBadges, showToast]
  );

  return (
    <I18nProvider locale={config.locale}>
      <AppearanceProvider
        theme={config.theme}
        preset={config.theme_preset}
        readingFont={config.reading_font}
        readingFontSize={config.reading_font_size}
      >
        <AppearanceSyncedAppIconProvider iconId={config.app_icon} syncDock={!loading}>
          <ModulesProvider modules={config.modules}>
        <DragDropProvider>
          <div className="h-screen w-screen flex overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
            {/* Concept A: Unified 3-Zone Left Rail */}
            <NookiRail
              spaces={config.spaces}
              projectGroups={config.project_groups ?? []}
              projectSortMode={config.project_sort_mode ?? 'manual'}
              projectRailGrouped={config.project_rail_grouped ?? true}
              railWidth={config.rail_width ?? 72}
              repoSummaries={repoSummaryMap}
              activeTarget={activeTarget}
              opsBySpace={opsBySpace}
              spaceIcons={spaceIcons}
              initialsMode={config.initials_mode}
              theme={config.theme}
              openDumpCount={openDumpCount}
              openTasksCount={openTasksCount}
              onSelectTarget={handleSelectTarget}
              onOpenPalette={() => setPaletteOpen(true)}
              onOpenProjectsHub={() => setActiveTarget({ kind: 'projects' })}
              onChangeRailWidth={(w) =>
                void runConfigMutation(() => api.setRailWidth(w))
              }
              onChangeProjectRailPrefs={(mode, grouped) =>
                void runConfigMutation(() => api.setProjectRailPrefs(mode, grouped))
              }
              onAutoGroupByFolder={() =>
                void runConfigMutation(
                  () => api.autoGroupProjectsByFolder(false),
                  'Projets regroupés par dossier parent ✨'
                )
              }
              onToggleGroupCollapsed={(gid) =>
                void runConfigMutation(() => api.toggleProjectGroupCollapsed(gid))
              }
              onTogglePinProject={(sid) =>
                void runConfigMutation(() => api.toggleSpacePinned(sid))
              }
              onAssignProjectGroup={(sid, gid) =>
                void runConfigMutation(() => api.assignProjectGroup(sid, gid))
              }
              onDeleteProjectGroup={(gid) =>
                void runConfigMutation(
                  () => api.deleteProjectGroup(gid),
                  'Groupe dissous (les projets sont conservés)'
                )
              }
              onMoveProjectDrop={(params) => void handleMoveProjectDrop(params)}
              onRequestCreateGroupWithProjects={(ids) => setPendingGroupProjectIds(ids)}
              onReorderProjectGroups={(gids) =>
                void runConfigMutation(() => api.reorderProjectGroups(gids))
              }
              onDropDumpOnSpace={(entry, sp) => void handleDropDumpOnSpace(entry, sp)}
              onAddProject={() => setAddProjectOpen(true)}
              onAddGrimoire={() => setAddGrimoireOpen(true)}
              onRenameSpace={(sid) => setRenameSpaceId(sid)}
              onCustomizeSpace={(sid) => setAppearanceSpaceId(sid)}
              onDetachSpace={(sid) => {
                const sp = config.spaces.find((s) => s.id === sid);
                const mode = sp?.kind === 'grimoire' ? 'notes' : 'docs';
                void api.openDetachedSpaceWindow(sid, mode).catch((e) => showToast(String(e)));
              }}
              onOpenSanctuaryWindow={() => {
                void api.openSanctuaryWindow().catch((e) => showToast(String(e)));
              }}
              onRemoveSpace={(sid) => void handleRemoveSpace(sid)}
              onCycleTheme={() => void handleCycleTheme()}
              onOpenSettings={() => setSettingsOpen(true)}
            />

            {/* Main Contextual Canvas */}
            <main className="flex-1 flex min-w-0 h-full overflow-hidden">
              {loading ? (
                <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
                  Ouverture de Nooki…
                </div>
              ) : (
                <Suspense
                  fallback={
                    <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
                      Chargement…
                    </div>
                  }
                >
                  {activeTarget.kind === 'projects' &&
                    (config.modules.git || config.modules.docs || config.modules.tickets || config.modules.tasks || config.modules.terminal) && (
                    <ProjectsHubView
                      projects={projectSpaces}
                      groups={config.project_groups ?? []}
                      sortMode={config.project_sort_mode ?? 'manual'}
                      railGrouped={config.project_rail_grouped ?? true}
                      activeSpaceId={config.active_space_id}
                      repoSummaries={repoSummaryMap}
                      spaceIcons={spaceIcons}
                      initialsMode={config.initials_mode}
                      onOpenProject={(sid) => selectSpace(sid)}
                      onDetachProject={(sid) => {
                        void api
                          .openDetachedSpaceWindow(sid, 'git')
                          .catch((e) => showToast(String(e)));
                      }}
                      onRenameProject={(sid) => setRenameSpaceId(sid)}
                      onCustomizeProject={(sid) => setAppearanceSpaceId(sid)}
                      onAddProject={() => setAddProjectOpen(true)}
                      onChangeRailPrefs={(mode, grouped) =>
                        runConfigMutation(() => api.setProjectRailPrefs(mode, grouped))
                      }
                      onTogglePin={(sid) => runConfigMutation(() => api.toggleSpacePinned(sid))}
                      onMoveProjectDrop={handleMoveProjectDrop}
                      onCreateGroup={(name, color, emoji) =>
                        runConfigMutation(
                          () => api.createProjectGroup(name, color, emoji),
                          `Groupe « ${name} » créé ✨`
                        )
                      }
                      onRequestCreateGroupWithProjects={(ids) => setPendingGroupProjectIds(ids)}
                      onUpdateGroup={(gid, name, color, emoji) =>
                        runConfigMutation(
                          () => api.updateProjectGroup(gid, name, color, emoji),
                          `Groupe « ${name} » mis à jour`
                        )
                      }
                      onDeleteGroup={(gid) =>
                        runConfigMutation(
                          () => api.deleteProjectGroup(gid),
                          'Groupe dissous (les projets sont conservés)'
                        )
                      }
                      onReorderProjectGroups={(gids) =>
                        runConfigMutation(() => api.reorderProjectGroups(gids))
                      }
                      onAutoGroupByFolder={() =>
                        runConfigMutation(
                          () => api.autoGroupProjectsByFolder(false),
                          'Projets regroupés par dossier parent ✨'
                        )
                      }
                    />
                  )}

                  {activeTarget.kind === 'sanctuary' && config.modules.sanctuary && (
                    <SanctuaryView
                      allSpaces={config.spaces}
                      refreshSignal={refreshSignal}
                      pendingProjectDrop={pendingDumpProjectDrop}
                      onConsumePendingProjectDrop={() => setPendingDumpProjectDrop(null)}
                      onDetachZen={() => {
                        void api.openSanctuaryWindow().catch((e) => showToast(String(e)));
                      }}
                      onToast={showToast}
                    />
                  )}

                {activeTarget.kind === 'tasks' && config.modules.tasks && (
                  <TasksWorkspace
                    space={null}
                    allSpaces={config.spaces}
                    refreshSignal={refreshSignal}
                    onJumpToFile={(sid, rel) => selectSpace(sid, rel)}
                    onToast={showToast}
                  />
                )}

                {activeTarget.kind === 'forge' && config.modules.forge && (
                  <ForgeWorkspace
                    config={config}
                    onOpenLocalSpace={(sid) => selectSpace(sid)}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onClonedProject={(sid) => void refreshAll({ kind: 'space', spaceId: sid })}
                    onToast={showToast}
                  />
                )}

                {activeTarget.kind === 'ssh' && config.modules.ssh && (
                  <SshWorkspace
                    config={config}
                    initialHostId={sshJumpTarget?.hostId ?? null}
                    initialRemotePath={sshJumpTarget?.remotePath ?? null}
                    onConsumeInitialJump={() => setSshJumpTarget(null)}
                    onConfigChanged={() => void refreshAll()}
                    onToast={showToast}
                  />
                )}

                {activeTarget.kind === 'space' && activeSpace?.kind === 'project' && (
                  <ProjectWorkspace
                    key={activeSpace.id}
                    space={activeSpace}
                    config={config}
                    repos={repos}
                    initialDocRelPath={jumpRelPath}
                    initialTicketId={jumpTicketId}
                    onConsumeInitialTicket={() => setJumpTicketId(null)}
                    opState={opsBySpace[activeSpace.id] ?? EMPTY_OP}
                    refreshSignal={refreshSignal}
                    onPatchOp={patchOp}
                    onSwitchRepo={(id) => selectSpace(id)}
                    onAddLocalRepo={() => void handleAddLocalQuick()}
                    onOpenScanModal={() => setScanOpen(true)}
                    onRemoveRepo={(id) => void handleRemoveSpace(id)}
                    onOpenSearch={() => setPaletteOpen(true)}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onOpenLinkedSsh={(hostId, remotePath) => {
                      setSshJumpTarget({ hostId, remotePath: remotePath ?? null });
                      setActiveTarget({ kind: 'ssh' });
                    }}
                    onRenameSpace={() => setRenameSpaceId(activeSpace.id)}
                    onCustomizeSpace={() => setAppearanceSpaceId(activeSpace.id)}
                    onReposChanged={() => void refreshAll()}
                    onActiveRepoSummaryUpdated={(summary) =>
                      setRepos((prev) => prev.map((r) => (r.id === summary.id ? summary : r)))
                    }
                    onConfigChanged={() => void refreshAll()}
                    onToast={showToast}
                  />
                )}

                {activeTarget.kind === 'space' && activeSpace?.kind === 'grimoire' && (
                  <GrimoireWorkspace
                    space={activeSpace}
                    allSpaces={config.spaces}
                    initialRelPath={jumpRelPath}
                    refreshSignal={refreshSignal}
                    onDetach={() => {
                      void api
                        .openDetachedSpaceWindow(activeSpace.id, 'notes')
                        .catch((e) => showToast(String(e)));
                    }}
                    onConfigChanged={() => void refreshAll()}
                    onToast={showToast}
                  />
                )}

                {activeTarget.kind === 'space' && !activeSpace && (
                  <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center">
                    <NookiIcon
                      alt="Nooki"
                      className="w-20 h-20 rounded-3xl object-cover shadow-lg ring-1 ring-white/15"
                    />
                    <div>
                      <h1 className="text-xl font-bold tracking-tight">Bienvenue dans Nooki</h1>
                      <p className="text-xs text-[var(--text-secondary)] mt-1 max-w-md">
                        Ajoute un projet Git, ouvre un Grimoire Markdown, ou connecte ton serveur
                        GitNook.
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2">
                      {(config.modules.git || config.modules.docs || config.modules.tickets || config.modules.tasks || config.modules.terminal) && (
                        <button
                          type="button"
                          onClick={() => setAddProjectOpen(true)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                          style={{ backgroundColor: 'var(--accent-strong)' }}
                        >
                          <FolderPlus className="w-4 h-4" />
                          Ajouter un projet
                        </button>
                      )}
                      {config.modules.grimoires && (
                        <button
                          type="button"
                          onClick={() => setAddGrimoireOpen(true)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium border hover:bg-[var(--bg-elevated)] cursor-pointer"
                          style={{ borderColor: 'var(--border-strong)' }}
                        >
                          <BookPlus className="w-4 h-4 text-[var(--accent)]" />
                          Nouveau Grimoire
                        </button>
                      )}
                      {config.modules.sanctuary && (
                        <button
                          type="button"
                          onClick={() => setActiveTarget({ kind: 'sanctuary' })}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium border hover:bg-[var(--bg-elevated)] cursor-pointer"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                          Sas de décharge
                        </button>
                      )}
                      {config.modules.forge && (
                        <button
                          type="button"
                          onClick={() => setActiveTarget({ kind: 'forge' })}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium border hover:bg-[var(--bg-elevated)] cursor-pointer"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <Globe className="w-4 h-4 text-[var(--accent)]" />
                          Forge GitNook
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </Suspense>
            )}
          </main>

          {/* Modals */}
          <CreateGroupFromDropModal
            open={Boolean(pendingGroupProjectIds && pendingGroupProjectIds.length > 0)}
            projects={pendingGroupProjects}
            existingGroupCount={(config.project_groups ?? []).length}
            spaceIcons={spaceIcons}
            initialsMode={config.initials_mode}
            onClose={() => setPendingGroupProjectIds(null)}
            onConfirm={async (name, color, emoji, projectIds) => {
              await runConfigMutation(
                () => api.createGroupWithProjects({ name, color, emoji, projectIds }),
                `Groupe « ${name} » créé ✨`
              );
            }}
          />

          <UniversalCommandPalette
            open={paletteOpen}
            spaces={config.spaces}
            onClose={() => setPaletteOpen(false)}
            onSelectHit={handlePaletteHit}
            onSelectSpace={(sid) => selectSpace(sid)}
            onAction={(act) => {
              if (act === 'sanctuary_zen') {
                void api.openSanctuaryWindow().catch((e) => showToast(String(e)));
              } else if (act === 'quick_capture') {
                void api.openQuickCaptureWindow().catch((e) => showToast(String(e)));
              } else if (act === 'tasks') {
                setActiveTarget({ kind: 'tasks' });
              } else if (act === 'forge') {
                setActiveTarget({ kind: 'forge' });
              } else if (act === 'ssh') {
                setActiveTarget({ kind: 'ssh' });
              } else if (act === 'reindex') {
                void api
                  .rebuildSearchIndex()
                  .then((n) => showToast(`Index FTS5 reconstruit (${n} entrées)`))
                  .catch((e) => showToast(String(e)));
              }
            }}
          />

          <OnboardingModal
            open={!loading && !config.modules.onboarding_completed}
            migration={config.migration}
            onSelectProfile={async (profile) => {
              const saved = await api.applyModuleProfile(profile);
              setConfig(saved);
              setActiveTarget(pickInitialTarget(saved));
              if (saved.modules.git) setFirstProject(true);
              showToast('Profil Nooki activé ✨');
            }}
          />

          {firstProject && (
            <FirstProject
              skip={() => setFirstProject(false)}
              choose={(choice) => {
                setFirstProject(false);
                setInitialProject(choice);
                setAddProjectOpen(true);
              }}
            />
          )}
          {addProjectOpen && (
            <AddProjectModal
              config={config}
              initial={initialProject}
              open
              onClose={() => {
                setAddProjectOpen(false);
                setInitialProject('local');
              }}
              onOpenScanModal={() => setScanOpen(true)}
              onAdded={(sid) => void refreshAll({ kind: 'space', spaceId: sid })}
            />
          )}

          <AddGrimoireModal
            open={addGrimoireOpen}
            onClose={() => setAddGrimoireOpen(false)}
            onAdded={(gid) => void refreshAll({ kind: 'space', spaceId: gid })}
          />

          <ScanFolderModal
            open={scanOpen}
            onClose={() => setScanOpen(false)}
            onImported={() => void refreshAll()}
          />

          <ProjectAppearanceModal
            open={Boolean(appearanceSpace)}
            space={appearanceSpace}
            onClose={() => setAppearanceSpaceId(null)}
            onUpdated={() => void refreshAll()}
          />

          <RenameSpaceModal
            open={Boolean(renameSpace)}
            space={renameSpace}
            onClose={() => setRenameSpaceId(null)}
            onRenamed={(res) => {
              setConfig(res.config);
              setRefreshSignal((n) => n + 1);
              void refreshAll();
              showToast(
                res.folder_renamed
                  ? `Projet & dossier renommés → ${res.new_path.split('/').pop()} ✨`
                  : 'Renommé avec succès ✨'
              );
            }}
          />

          <SettingsModal
            open={settingsOpen}
            config={config}
            updater={updater}
            onClose={() => setSettingsOpen(false)}
            onSaveConfig={handleSaveConfig}
            onToast={showToast}
          />

          <UpdateBanner updater={updater} />

          {toast && (
            <div
              role="status"
              className="fixed bottom-4 right-4 z-50 max-w-md px-4 py-2.5 rounded-xl border text-xs shadow-lg"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              {toast}
            </div>
          )}
          </div>
        </DragDropProvider>
      </ModulesProvider>
      </AppearanceSyncedAppIconProvider>
      </AppearanceProvider>
    </I18nProvider>
  );
}

export default App;
