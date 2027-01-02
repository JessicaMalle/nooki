// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectWorkspace } from './ProjectWorkspace';
import { ModulesProvider } from '@/context/ModulesContext';
import type { ModulesConfig, NookiConfig, SpaceEntry } from '@/types';

const apiMocks = vi.hoisted(() => ({
  inspectDirectory: vi.fn(async () => ({ is_git_repo: true, is_dir: true })),
  ticketsGetBoard: vi.fn(async () => ({
    config: { columns: [{ id: 'doing', category: 'in_progress' }] },
    tickets: [],
    stats: { lockedCount: 0 },
  })),
  terminalListSessions: vi.fn(async () => []),
  sshSetProjectLink: vi.fn(async () => undefined),
  setProjectLinkedGrimoire: vi.fn(async () => undefined),
  openDetachedSpaceWindow: vi.fn(async () => undefined),
}));

vi.mock('@/lib/tauri', () => ({
  api: apiMocks,
  pickDirectory: vi.fn(async () => null),
}));

vi.mock('@/lib/windowEvents', () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock('@/components/git/GitWorkspace', () => ({
  GitWorkspace: () => <div data-testid="mock-git" />,
}));
vi.mock('@/components/workspace/WorkspaceLayout', () => ({
  WorkspaceLayout: () => <div data-testid="mock-docs" />,
}));
vi.mock('@/components/tickets/TicketsWorkspace', () => ({
  TicketsWorkspace: () => <div data-testid="mock-tickets" />,
}));
vi.mock('@/components/tasks/TasksWorkspace', () => ({
  TasksWorkspace: () => <div data-testid="mock-tasks" />,
}));
vi.mock('@/components/terminal/TerminalWorkspace', () => ({
  TerminalWorkspace: () => <div data-testid="mock-terminal" />,
}));
vi.mock('@/components/notes/GrimoireWorkspace', () => ({
  GrimoireWorkspace: () => <div data-testid="mock-grimoire" />,
}));
vi.mock('@/components/collaboration/Collaboration', () => ({
  CollaborationWorkspace: () => <div data-testid="mock-collab" />,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const MODULES: ModulesConfig = {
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

const SPACE: SpaceEntry = {
  id: 'proj-docnook',
  kind: 'project',
  name: 'docnook',
  path: '/Users/dev/Projects/apps/docnook',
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
};

const GRIMOIRE: SpaceEntry = {
  ...SPACE,
  id: 'grim-1',
  kind: 'grimoire',
  name: 'Notes Dev',
  emoji: '📓',
};

const CONFIG = {
  spaces: [SPACE, GRIMOIRE],
  initials_mode: 'smart',
  ui_bridge_mode: true,
  modules: MODULES,
  ssh: {
    default_view: 'columns',
    show_hidden_files: false,
    sync_terminal_cwd: false,
    confirm_delete: true,
    hosts: [{ id: 'srv-1', name: 'Prod EU' }],
    project_links: {},
  },
} as unknown as NookiConfig;

describe('ProjectWorkspace collision-proof header', () => {
  it('keeps the top toolbar compact and consolidates secondary actions inside the overflow menu', async () => {
    const onRenameSpace = vi.fn();
    const onCustomizeSpace = vi.fn();
    const onConfigChanged = vi.fn();
    const onToast = vi.fn();

    render(
      <ModulesProvider modules={MODULES}>
        <ProjectWorkspace
          space={SPACE}
          config={CONFIG}
          repos={[]}
          opState={{ committing: false, pushing: false, pulling: false, fetching: false }}
          refreshSignal={0}
          onPatchOp={vi.fn()}
          onSwitchRepo={vi.fn()}
          onAddLocalRepo={vi.fn()}
          onOpenScanModal={vi.fn()}
          onRemoveRepo={vi.fn()}
          onOpenSearch={vi.fn()}
          onOpenSettings={vi.fn()}
          onRenameSpace={onRenameSpace}
          onCustomizeSpace={onCustomizeSpace}
          onReposChanged={vi.fn()}
          onActiveRepoSummaryUpdated={vi.fn()}
          onConfigChanged={onConfigChanged}
          onToast={onToast}
        />
      </ModulesProvider>
    );

    const header = document.querySelector('header.nooki-workspace-header');
    expect(header).toBeTruthy();

    const toolbar = screen.getByRole('toolbar', { name: 'Outils du projet' });
    // Right toolbar stays strictly project-scoped: Étage, Vues, Plus d'actions
    expect(toolbar.querySelectorAll(':scope > button').length).toBe(3);

    // Open overflow menu and verify secondary actions are accessible
    fireEvent.click(screen.getByRole('button', { name: "Plus d'actions du projet" }));
    expect(screen.getByRole('menuitem', { name: 'Renommer projet / dossier' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Personnaliser couleur & icône' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'Détacher dans une fenêtre' })).toBeTruthy();

    // Navigate into Grimoire sub-view inside the menu and link a Grimoire
    fireEvent.click(screen.getByRole('menuitem', { name: /Associer un Grimoire/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Notes Dev/ }));
    await waitFor(() =>
      expect(apiMocks.setProjectLinkedGrimoire).toHaveBeenCalledWith('proj-docnook', 'grim-1')
    );

    // Reopen and verify Rename triggers callback
    fireEvent.click(screen.getByRole('button', { name: "Plus d'actions du projet" }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Renommer projet / dossier' }));
    expect(onRenameSpace).toHaveBeenCalledTimes(1);
  });
});
