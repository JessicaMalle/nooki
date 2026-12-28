// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectsHubView } from '@/components/projects/ProjectsHubView';
import { SanctuaryView } from '@/components/sanctuary/SanctuaryView';
import { NookiRail } from '@/components/shell/NookiRail';
import {
  RenameSpaceModal,
  suggestFolderSlug,
  validateFolderNameClient,
} from '@/components/shell/RenameSpaceModal';
import { UpdateBanner } from '@/components/shell/UpdateBanner';
import { DragDropProvider } from '@/context/DragDropContext';
import { ModulesProvider } from '@/context/ModulesContext';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground } from '@/lib/projectIcons';
import type { ModulesConfig, ProjectGroup, RepoSummary, SpaceEntry } from '@/types';

const renameSpaceMock = vi.hoisted(() => vi.fn());
const listDumpEntriesMock = vi.hoisted(() => vi.fn());
const terminalListSessionsMock = vi.hoisted(() => vi.fn().mockResolvedValue([]));
const terminalCloseSpaceSessionsMock = vi.hoisted(() => vi.fn().mockResolvedValue(0));

vi.mock('@/lib/tauri', () => ({
  api: {
    renameSpace: renameSpaceMock,
    listDumpEntries: listDumpEntriesMock,
    terminalListSessions: terminalListSessionsMock,
    terminalCloseSpaceSessions: terminalCloseSpaceSessionsMock,
  },
}));

vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div>{children}</div> : null,
}));

const SAMPLE_GROUPS: ProjectGroup[] = [
  {
    id: 'grp-godot',
    name: 'Godot',
    color: '#10b981',
    emoji: '🎮',
    collapsed: true,
    sort_order: 0,
  },
  {
    id: 'grp-empty',
    name: 'Clients',
    color: '#f59e0b',
    emoji: '💼',
    collapsed: false,
    sort_order: 1,
  },
];

const SAMPLE_SPACES: SpaceEntry[] = [
  {
    id: 'proj-1',
    kind: 'project',
    name: 'docnook',
    path: '/tmp/apps/docnook',
    color: '#7c3aed',
    emoji: null,
    icon_file: null,
    lucide_icon: null,
    push_target: '__all__',
    pinned: false,
    group_id: null,
    sort_order: 0,
    pinned_paths: [],
    auto_sync_enabled: false,
    auto_sync_interval_secs: 60,
    linked_grimoire_id: null,
    last_opened_at: null,
  },
  {
    id: 'proj-2',
    kind: 'project',
    name: 'aetherloom',
    path: '/tmp/godot/aetherloom',
    color: '#10b981',
    emoji: null,
    icon_file: null,
    lucide_icon: null,
    push_target: '__all__',
    pinned: false,
    group_id: 'grp-godot',
    sort_order: 1,
    pinned_paths: [],
    auto_sync_enabled: false,
    auto_sync_interval_secs: 60,
    linked_grimoire_id: null,
    last_opened_at: null,
  },
  {
    id: 'proj-3',
    kind: 'project',
    name: 'nooki-web',
    path: '/tmp/apps/nooki-web',
    color: '#3b82f6',
    emoji: null,
    icon_file: null,
    lucide_icon: null,
    push_target: '__all__',
    pinned: false,
    group_id: null,
    sort_order: 2,
    pinned_paths: [],
    auto_sync_enabled: false,
    auto_sync_interval_secs: 60,
    linked_grimoire_id: null,
    last_opened_at: null,
  },
  {
    id: 'grim-1',
    kind: 'grimoire',
    name: 'Game Design Bible',
    path: '/tmp/grimoire',
    color: null,
    emoji: '📓',
    icon_file: null,
    lucide_icon: null,
    push_target: 'origin',
    pinned: false,
    group_id: null,
    sort_order: 0,
    pinned_paths: [],
    auto_sync_enabled: true,
    auto_sync_interval_secs: 60,
    linked_grimoire_id: null,
    last_opened_at: null,
  },
];

const FULL_MODULES: ModulesConfig = {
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
};

const baseRailProps = {
  spaces: SAMPLE_SPACES,
  projectGroups: SAMPLE_GROUPS,
  projectSortMode: 'manual' as const,
  projectRailGrouped: true,
  railWidth: 72,
  repoSummaries: new Map<string, RepoSummary>(),
  activeTarget: { kind: 'space' as const, spaceId: 'proj-1' },
  opsBySpace: {},
  spaceIcons: {},
  initialsMode: 'smart' as const,
  theme: 'dark' as const,
  openDumpCount: 3,
  openTasksCount: 5,
  onSelectTarget: vi.fn(),
  onOpenPalette: vi.fn(),
  onOpenProjectsHub: vi.fn(),
  onChangeRailWidth: vi.fn(),
  onChangeProjectRailPrefs: vi.fn(),
  onAutoGroupByFolder: vi.fn(),
  onToggleGroupCollapsed: vi.fn(),
  onTogglePinProject: vi.fn(),
  onAssignProjectGroup: vi.fn(),
  onDeleteProjectGroup: vi.fn(),
  onMoveProjectDrop: vi.fn(),
  onRequestCreateGroupWithProjects: vi.fn(),
  onReorderProjectGroups: vi.fn(),
  onDropDumpOnSpace: vi.fn(),
  onAddProject: vi.fn(),
  onAddGrimoire: vi.fn(),
  onRenameSpace: vi.fn(),
  onCustomizeSpace: vi.fn(),
  onDetachSpace: vi.fn(),
  onOpenSanctuaryWindow: vi.fn(),
  onRemoveSpace: vi.fn(),
  onCycleTheme: vi.fn(),
  onOpenSettings: vi.fn(),
};

function mockRect(el: Element, rect: { left: number; top: number; width: number; height: number }) {
  const domRect = {
    left: rect.left,
    top: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    width: rect.width,
    height: rect.height,
    x: rect.left,
    y: rect.top,
    toJSON: () => ({}),
  };
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(domRect as DOMRect);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Nooki modularity, Drag-and-Drop Rail & ProjectsHubView', () => {
  it('computes smart, first_two, and first_last initials accurately', () => {
    expect(computeProjectInitials('my-cool-app', 'smart')).toBe('MC');
    expect(computeProjectInitials('DocNook', 'smart')).toBe('DN');
    expect(computeProjectInitials('nooki', 'first_two')).toBe('NO');
    expect(computeProjectInitials('nooki', 'first_last')).toBe('NI');
  });

  it('chooses readable contrast foreground for light and dark hex colors', () => {
    expect(getContrastForeground('#ffffff')).toBe('#1e1629');
    expect(getContrastForeground('#111827')).toBe('#ffffff');
  });

  it('renders collapsible Discord-style folders (including empty groups) and triggers Mes Projets hub', () => {
    const onSelectTarget = vi.fn();
    const onOpenProjectsHub = vi.fn();
    const onToggleGroupCollapsed = vi.fn();

    render(
      <ModulesProvider modules={FULL_MODULES}>
        <DragDropProvider>
          <NookiRail
            {...baseRailProps}
            onSelectTarget={onSelectTarget}
            onOpenProjectsHub={onOpenProjectsHub}
            onToggleGroupCollapsed={onToggleGroupCollapsed}
          />
        </DragDropProvider>
      </ModulesProvider>
    );

    expect(screen.getByLabelText('Sas de décharge mentale')).toBeTruthy();
    expect(screen.getByLabelText('Toutes mes tâches')).toBeTruthy();
    expect(screen.getByLabelText('Game Design Bible')).toBeTruthy();
    expect(screen.getByLabelText('docnook')).toBeTruthy();
    // aetherloom is inside collapsed folder grp-godot, so folder tile is visible instead
    expect(screen.queryByLabelText('aetherloom')).toBeNull();
    // Empty group grp-empty is visible too!
    expect(screen.getByTestId('rail-folder-grp-empty')).toBeTruthy();

    const folderBtn = screen.getByLabelText('Dossier Godot (1 projets)');
    fireEvent.click(folderBtn);
    expect(onToggleGroupCollapsed).toHaveBeenCalledWith('grp-godot');

    fireEvent.click(screen.getByLabelText('Mes Projets (⌘P)'));
    expect(onOpenProjectsHub).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Serveurs SSH et SFTP'));
    expect(onSelectTarget).toHaveBeenCalledWith({ kind: 'ssh' });

    fireEvent.click(screen.getByLabelText('Forge GitNook et GitHub'));
    expect(onSelectTarget).toHaveBeenCalledWith({ kind: 'forge' });
  });

  it('strictly hides disabled modules from the rail DOM (dev_duo profile)', () => {
    const devDuo: ModulesConfig = {
      ...FULL_MODULES,
      grimoires: false,
      sanctuary: false,
      forge: false,
      ssh: false,
      active_profile: 'dev_duo',
    };

    render(
      <ModulesProvider modules={devDuo}>
        <DragDropProvider>
          <NookiRail {...baseRailProps} />
        </DragDropProvider>
      </ModulesProvider>
    );

    expect(screen.queryByLabelText('Sas de décharge mentale')).toBeNull();
    expect(screen.queryByLabelText('Game Design Bible')).toBeNull();
    expect(screen.queryByLabelText('Forge GitNook et GitHub')).toBeNull();
    expect(screen.queryByLabelText('Serveurs SSH et SFTP')).toBeNull();
    expect(screen.getByLabelText('docnook')).toBeTruthy();
  });

  it('supports Pointer-Events drag-and-drop in ProjectsHubView (Board & Grid) including empty group columns', () => {
    const onOpenProject = vi.fn();
    const onMoveProjectDrop = vi.fn().mockResolvedValue(undefined);
    const onRequestCreateGroupWithProjects = vi.fn();
    const projectsOnly = SAMPLE_SPACES.filter((s) => s.kind === 'project');

    render(
      <DragDropProvider>
        <ProjectsHubView
          projects={projectsOnly}
          groups={SAMPLE_GROUPS}
          sortMode="alpha"
          railGrouped
          activeSpaceId="proj-1"
          repoSummaries={new Map()}
          spaceIcons={{}}
          initialsMode="smart"
          onOpenProject={onOpenProject}
          onDetachProject={vi.fn()}
          onRenameProject={vi.fn()}
          onCustomizeProject={vi.fn()}
          onAddProject={vi.fn()}
          onChangeRailPrefs={vi.fn().mockResolvedValue(undefined)}
          onTogglePin={vi.fn().mockResolvedValue(undefined)}
          onMoveProjectDrop={onMoveProjectDrop}
          onCreateGroup={vi.fn().mockResolvedValue(undefined)}
          onRequestCreateGroupWithProjects={onRequestCreateGroupWithProjects}
          onUpdateGroup={vi.fn().mockResolvedValue(undefined)}
          onDeleteGroup={vi.fn().mockResolvedValue(undefined)}
          onReorderProjectGroups={vi.fn().mockResolvedValue(undefined)}
          onAutoGroupByFolder={vi.fn().mockResolvedValue(undefined)}
        />
      </DragDropProvider>
    );

    // Default Board mode shows Favorites, Godot, empty Clients column, Ungrouped, and "+ Nouveau groupe"
    expect(screen.getByTestId('hub-column-__pinned__')).toBeTruthy();
    expect(screen.getByTestId('hub-column-grp-godot')).toBeTruthy();
    expect(screen.getByTestId('hub-column-grp-empty')).toBeTruthy();
    expect(screen.getByTestId('hub-new-group-column')).toBeTruthy();

    // Drag docnook card into empty Clients column body
    const card = screen.getByTestId('hub-project-card-proj-1');
    const emptyColBody = screen
      .getByTestId('hub-column-grp-empty')
      .querySelector('[data-dnd-scroll="y"]')!;
    mockRect(card, { left: 10, top: 10, width: 260, height: 90 });
    mockRect(emptyColBody, { left: 400, top: 60, width: 280, height: 400 });

    fireEvent.pointerDown(card, { button: 0, pointerId: 1, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 450, clientY: 180 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 450, clientY: 180 });

    expect(onMoveProjectDrop).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: 'proj-1',
        updateGroup: true,
        targetGroupId: 'grp-empty',
        pinned: false,
      })
    );

    // Drag docnook card onto "+ Nouveau groupe" column
    const newGroupCol = screen.getByTestId('hub-new-group-column');
    mockRect(newGroupCol, { left: 800, top: 60, width: 240, height: 200 });
    fireEvent.pointerDown(card, { button: 0, pointerId: 2, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: 900, clientY: 120 });
    fireEvent.pointerUp(window, { pointerId: 2, clientX: 900, clientY: 120 });

    expect(onRequestCreateGroupWithProjects).toHaveBeenCalledWith(['proj-1']);

    // Search filters projects and click opens project
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'aether' } });
    expect(screen.queryByText('docnook')).toBeNull();
    fireEvent.click(screen.getByText('aetherloom'));
    expect(onOpenProject).toHaveBeenCalledWith('proj-2');
  });

  it('supports Pointer-Events drag onto folder and project-on-project merge in NookiRail', () => {
    const onMoveProjectDrop = vi.fn();
    const onRequestCreateGroupWithProjects = vi.fn();

    render(
      <ModulesProvider modules={FULL_MODULES}>
        <DragDropProvider>
          <NookiRail
            {...baseRailProps}
            onMoveProjectDrop={onMoveProjectDrop}
            onRequestCreateGroupWithProjects={onRequestCreateGroupWithProjects}
          />
        </DragDropProvider>
      </ModulesProvider>
    );

    const proj1Btn = screen.getByLabelText('docnook');
    const proj3Btn = screen.getByLabelText('nooki-web');
    const godotFolder = screen.getByTestId('rail-folder-grp-godot');

    mockRect(proj1Btn, { left: 16, top: 200, width: 40, height: 40 });
    mockRect(proj3Btn, { left: 16, top: 250, width: 40, height: 40 });
    mockRect(godotFolder, { left: 16, top: 140, width: 40, height: 40 });

    // 1. Drag docnook into collapsed Godot folder
    fireEvent.pointerDown(proj1Btn, { button: 0, pointerId: 10, clientX: 36, clientY: 220 });
    fireEvent.pointerMove(window, { pointerId: 10, clientX: 36, clientY: 160 });
    fireEvent.pointerUp(window, { pointerId: 10, clientX: 36, clientY: 160 });

    expect(onMoveProjectDrop).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: 'proj-1',
        updateGroup: true,
        targetGroupId: 'grp-godot',
        pinned: false,
      })
    );

    // 2. Drag docnook onto center of ungrouped nooki-web -> triggers merge group creation
    fireEvent.pointerDown(proj1Btn, { button: 0, pointerId: 11, clientX: 36, clientY: 220 });
    fireEvent.pointerMove(window, { pointerId: 11, clientX: 36, clientY: 270 });
    fireEvent.pointerUp(window, { pointerId: 11, clientX: 36, clientY: 270 });

    expect(onRequestCreateGroupWithProjects).toHaveBeenCalledWith(['proj-1', 'proj-3']);
  });

  it('supports cross-surface drag of a Sanctuary thought onto a Grimoire in NookiRail', async () => {
    const sampleDump = {
      id: 'dump-1',
      filePath: 'dumps/2026-12-27.md',
      content: 'Idée de mécanique de combat',
      createdAt: '2026-12-27T18:00:00Z',
      category: 'jeu',
      status: 'open',
      movedTo: null,
    };
    listDumpEntriesMock.mockResolvedValueOnce([sampleDump]);
    const onDropDumpOnSpace = vi.fn();

    render(
      <ModulesProvider modules={FULL_MODULES}>
        <DragDropProvider>
          <div className="flex">
            <NookiRail {...baseRailProps} onDropDumpOnSpace={onDropDumpOnSpace} />
            <SanctuaryView
              allSpaces={SAMPLE_SPACES}
              refreshSignal={0}
              onToast={vi.fn()}
            />
          </div>
        </DragDropProvider>
      </ModulesProvider>
    );

    const dumpCard = await screen.findByTestId('sanctuary-dump-dump-1');
    const grimoireTile = screen.getByLabelText('Game Design Bible');
    mockRect(dumpCard, { left: 300, top: 200, width: 400, height: 60 });
    mockRect(grimoireTile, { left: 16, top: 180, width: 40, height: 40 });

    fireEvent.pointerDown(dumpCard, { button: 0, pointerId: 21, clientX: 350, clientY: 220 });
    fireEvent.pointerMove(window, { pointerId: 21, clientX: 36, clientY: 200 });
    fireEvent.pointerUp(window, { pointerId: 21, clientX: 36, clientY: 200 });

    expect(onDropDumpOnSpace).toHaveBeenCalledWith(sampleDump, SAMPLE_SPACES[3]);
  });

  it('expands the left rail with full labels and reveals rich hovercard tooltip on repo focus', () => {
    const onChangeRailWidth = vi.fn();
    const summaryMap = new Map<string, RepoSummary>([
      [
        'proj-1',
        {
          id: 'proj-1',
          name: 'docnook',
          path: '/tmp/apps/docnook',
          icon: '📚',
          description: '',
          initialized: true,
          doc_count: 9,
          is_git_repo: true,
          branch: 'feat/nooki',
          doc_dirty_count: 1,
          code_dirty_count: 2,
          code_commits_since_doc: 1,
          recent_code_files: [],
          ahead: 4,
          behind: 0,
          has_remote: true,
          remotes: ['origin'],
          last_commit_message: 'Polish expandable left rail',
          last_commit_timestamp: null,
          last_opened_at: null,
        },
      ],
    ]);

    const view = render(
      <ModulesProvider modules={FULL_MODULES}>
        <DragDropProvider>
          <NookiRail
            {...baseRailProps}
            railWidth={72}
            repoSummaries={summaryMap}
            onChangeRailWidth={onChangeRailWidth}
          />
        </DragDropProvider>
      </ModulesProvider>
    );

    fireEvent.focus(screen.getByLabelText('docnook'));
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toContain('feat/nooki');
    expect(tip.textContent).toContain('3 fichiers modifiés');
    expect(tip.textContent).toContain('4 à pousser');
    expect(tip.textContent).toContain('Polish expandable left rail');

    fireEvent.click(screen.getByLabelText('Agrandir la barre latérale'));
    expect(onChangeRailWidth).toHaveBeenCalledWith(248);

    view.rerender(
      <ModulesProvider modules={FULL_MODULES}>
        <DragDropProvider>
          <NookiRail
            {...baseRailProps}
            railWidth={248}
            repoSummaries={summaryMap}
            onChangeRailWidth={onChangeRailWidth}
          />
        </DragDropProvider>
      </ModulesProvider>
    );

    expect(screen.getByText('Sas de décharge')).toBeTruthy();
    expect(screen.getByText('Godot')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Réduire la barre latérale'));
    expect(onChangeRailWidth).toHaveBeenCalledWith(72);
  });

  it('validates folder names strictly and keeps RenameSpaceModal open with backend errors', async () => {
    expect(validateFolderNameClient('../escape')).not.toBeNull();
    expect(validateFolderNameClient('bad:name')).not.toBeNull();
    expect(validateFolderNameClient('CON')).not.toBeNull();
    expect(validateFolderNameClient('aetherloom-v2')).toBeNull();
    expect(suggestFolderSlug('Mon Super Jeu 2D !')).toBe('mon-super-jeu-2d');

    renameSpaceMock.mockRejectedValueOnce(
      'Un fichier ou dossier nommé « existing » existe déjà dans « apps ».'
    );
    const onClose = vi.fn();
    const onRenamed = vi.fn();

    render(
      <RenameSpaceModal
        open
        space={SAMPLE_SPACES[0]}
        onClose={onClose}
        onRenamed={onRenamed}
      />
    );

    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    const folderInput = screen.getByLabelText('Nouveau nom du dossier');

    fireEvent.change(folderInput, { target: { value: 'bad/path' } });
    expect(screen.getByText(/Caractères interdits/)).toBeTruthy();
    const submitBtn = screen.getByRole('button', { name: /Renommer projet & dossier/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(folderInput, { target: { value: 'existing' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('existe déjà');
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(onRenamed).not.toHaveBeenCalled();
  });

  it('renders UpdateBanner when a new Nooki release is available and triggers install', () => {
    const installUpdate = vi.fn().mockResolvedValue(undefined);
    const dismissBanner = vi.fn();

    render(
      <UpdateBanner
        updater={{
          currentVersion: '0.2.0',
          status: 'available',
          availableVersion: '0.3.0',
          releaseNotes: 'Améliorations et correctifs.',
          releaseDate: null,
          progressPct: null,
          downloadedBytes: 0,
          totalBytes: null,
          error: null,
          dismissed: false,
          checkForUpdates: vi.fn().mockResolvedValue(undefined),
          installUpdate,
          dismissBanner,
        }}
      />
    );

    expect(screen.getByText('Nooki v0.3.0 disponible')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Mettre à jour/i }));
    expect(installUpdate).toHaveBeenCalledTimes(1);
  });
});
