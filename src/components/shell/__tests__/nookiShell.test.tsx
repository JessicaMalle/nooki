// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NookiRail } from '@/components/shell/NookiRail';
import { ProjectsLibraryModal } from '@/components/shell/ProjectsLibraryModal';
import {
  RenameSpaceModal,
  suggestFolderSlug,
  validateFolderNameClient,
} from '@/components/shell/RenameSpaceModal';
import { UpdateBanner } from '@/components/shell/UpdateBanner';
import { ModulesProvider } from '@/context/ModulesContext';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground } from '@/lib/projectIcons';
import type { ModulesConfig, ProjectGroup, RepoSummary, SpaceEntry } from '@/types';

const renameSpaceMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/tauri', () => ({
  api: {
    renameSpace: renameSpaceMock,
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
  tasks: true,
  forge: true,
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
  onOpenProjectsModal: vi.fn(),
  onChangeRailWidth: vi.fn(),
  onChangeProjectRailPrefs: vi.fn(),
  onAutoGroupByFolder: vi.fn(),
  onToggleGroupCollapsed: vi.fn(),
  onTogglePinProject: vi.fn(),
  onAssignProjectGroup: vi.fn(),
  onDeleteProjectGroup: vi.fn(),
  onReorderProjects: vi.fn(),
  onReorderProjectGroups: vi.fn(),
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

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Nooki modularity, Discord folders & ProjectsLibraryModal', () => {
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

  it('renders collapsible Discord-style folder tiles and triggers Mes Projets & sort controls', () => {
    const onSelectTarget = vi.fn();
    const onOpenProjectsModal = vi.fn();
    const onToggleGroupCollapsed = vi.fn();

    render(
      <ModulesProvider modules={FULL_MODULES}>
        <NookiRail
          {...baseRailProps}
          onSelectTarget={onSelectTarget}
          onOpenProjectsModal={onOpenProjectsModal}
          onToggleGroupCollapsed={onToggleGroupCollapsed}
        />
      </ModulesProvider>
    );

    expect(screen.getByLabelText('Sas de décharge mentale')).toBeTruthy();
    expect(screen.getByLabelText('Toutes mes tâches')).toBeTruthy();
    expect(screen.getByLabelText('Game Design Bible')).toBeTruthy();
    expect(screen.getByLabelText('docnook')).toBeTruthy();
    // aetherloom is inside collapsed folder grp-godot, so folder tile is visible instead
    expect(screen.queryByLabelText('aetherloom')).toBeNull();
    const folderBtn = screen.getByLabelText('Dossier Godot (1 projets)');
    fireEvent.click(folderBtn);
    expect(onToggleGroupCollapsed).toHaveBeenCalledWith('grp-godot');

    fireEvent.click(screen.getByLabelText('Mes Projets (⌘P)'));
    expect(onOpenProjectsModal).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByLabelText('Forge GitNook et GitHub'));
    expect(onSelectTarget).toHaveBeenCalledWith({ kind: 'forge' });
  });

  it('strictly hides disabled modules from the rail DOM (dev_duo profile)', () => {
    const devDuo: ModulesConfig = {
      ...FULL_MODULES,
      grimoires: false,
      sanctuary: false,
      forge: false,
      active_profile: 'dev_duo',
    };

    render(
      <ModulesProvider modules={devDuo}>
        <NookiRail {...baseRailProps} />
      </ModulesProvider>
    );

    expect(screen.queryByLabelText('Sas de décharge mentale')).toBeNull();
    expect(screen.queryByLabelText('Game Design Bible')).toBeNull();
    expect(screen.queryByLabelText('Forge GitNook et GitHub')).toBeNull();
    expect(screen.getByLabelText('docnook')).toBeTruthy();
  });

  it('filters projects by query and group inside ProjectsLibraryModal and opens on click', () => {
    const onOpenProject = vi.fn();
    const onClose = vi.fn();
    const projectsOnly = SAMPLE_SPACES.filter((s) => s.kind === 'project');

    render(
      <ProjectsLibraryModal
        open
        projects={projectsOnly}
        groups={SAMPLE_GROUPS}
        sortMode="alpha"
        railGrouped
        activeSpaceId="proj-1"
        repoSummaries={new Map()}
        spaceIcons={{}}
        initialsMode="smart"
        onClose={onClose}
        onOpenProject={onOpenProject}
        onDetachProject={vi.fn()}
        onRenameProject={vi.fn()}
        onCustomizeProject={vi.fn()}
        onAddProject={vi.fn()}
        onChangeRailPrefs={vi.fn().mockResolvedValue(undefined)}
        onTogglePin={vi.fn().mockResolvedValue(undefined)}
        onAssignGroup={vi.fn().mockResolvedValue(undefined)}
        onCreateGroup={vi.fn().mockResolvedValue(undefined)}
        onUpdateGroup={vi.fn().mockResolvedValue(undefined)}
        onDeleteGroup={vi.fn().mockResolvedValue(undefined)}
        onAutoGroupByFolder={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.getByText('docnook')).toBeTruthy();
    expect(screen.getByText('aetherloom')).toBeTruthy();

    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'aether' } });
    expect(screen.queryByText('docnook')).toBeNull();
    fireEvent.click(screen.getByText('aetherloom'));
    expect(onOpenProject).toHaveBeenCalledWith('proj-2');
    expect(onClose).toHaveBeenCalledTimes(1);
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
        <NookiRail
          {...baseRailProps}
          railWidth={72}
          repoSummaries={summaryMap}
          onChangeRailWidth={onChangeRailWidth}
        />
      </ModulesProvider>
    );

    // Focus repo tile -> rich tooltip renders immediately with branch, dirty, ahead & last commit
    fireEvent.focus(screen.getByLabelText('docnook'));
    const tip = screen.getByRole('tooltip');
    expect(tip.textContent).toContain('feat/nooki');
    expect(tip.textContent).toContain('3 fichiers modifiés');
    expect(tip.textContent).toContain('4 à pousser');
    expect(tip.textContent).toContain('Polish expandable left rail');

    // Expand rail button triggers width change to expanded mode
    fireEvent.click(screen.getByLabelText('Agrandir la barre latérale'));
    expect(onChangeRailWidth).toHaveBeenCalledWith(248);

    // Expanded rail renders full text labels & collapse button
    view.rerender(
      <ModulesProvider modules={FULL_MODULES}>
        <NookiRail
          {...baseRailProps}
          railWidth={248}
          repoSummaries={summaryMap}
          onChangeRailWidth={onChangeRailWidth}
        />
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

    // Invalid character disables submit & shows live hint
    fireEvent.change(folderInput, { target: { value: 'bad/path' } });
    expect(screen.getByText(/Caractères interdits/)).toBeTruthy();
    const submitBtn = screen.getByRole('button', { name: /Renommer projet & dossier/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);

    // Valid name triggers IPC, shows backend collision alert, and keeps modal open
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
