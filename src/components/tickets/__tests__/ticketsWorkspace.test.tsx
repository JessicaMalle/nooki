// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DragDropProvider } from '@/context/DragDropContext';
import type { BoardSnapshot, SpaceEntry, Ticket, TicketDetail } from '@/types';
import { TicketsWorkspace } from '../TicketsWorkspace';

const SAMPLE_SPACE: SpaceEntry = {
  id: 'space-1',
  kind: 'project',
  name: 'DocNook',
  path: '/tmp/docnook',
  color: '#7c3aed',
  emoji: '📚',
  icon_file: null,
  lucide_icon: null,
  push_target: '__all__',
  pinned: false,
  group_id: null,
  sort_order: 0,
  pinned_paths: [],
  auto_sync_enabled: false,
  auto_sync_interval_secs: 300,
  linked_grimoire_id: null,
  tickets_storage: 'repo',
  last_opened_at: null,
};

const TICKET_1: Ticket = {
  id: 'DOCN-001',
  number: 1,
  title: 'Implémenter le tableau Kanban',
  ticketType: 'story',
  status: 'todo',
  priority: 'high',
  order: 1000,
  labels: ['frontend'],
  assignee: null,
  reporter: 'jessica',
  epicId: null,
  sprintId: null,
  storyPoints: 5,
  dueDate: null,
  branch: null,
  linkedFiles: ['src/App.tsx'],
  linkedCommits: [],
  blockedBy: [],
  agentLock: null,
  description: 'Ajouter des colonnes Kanban avec drag-and-drop.',
  acceptanceCriteria: [
    { text: 'Colonnes visibles', done: false },
    { text: 'Filtres actifs', done: true },
  ],
  comments: [],
  createdAt: '2026-12-28T10:00:00Z',
  updatedAt: '2026-12-28T10:00:00Z',
  filePath: 'tickets/DOCN-001.md',
};

const TICKET_2: Ticket = {
  id: 'DOCN-002',
  number: 2,
  title: 'Corriger le focus clavier',
  ticketType: 'bug',
  status: 'in_progress',
  priority: 'urgent',
  order: 1000,
  labels: ['bug'],
  assignee: 'agent:antigravity',
  reporter: 'jessica',
  epicId: null,
  sprintId: null,
  storyPoints: 2,
  dueDate: null,
  branch: 'fix/DOCN-002',
  linkedFiles: [],
  linkedCommits: [],
  blockedBy: ['DOCN-001'],
  agentLock: {
    agent: 'antigravity',
    claimedAt: '2026-12-28T11:00:00Z',
    sessionId: null,
  },
  description: '',
  acceptanceCriteria: [],
  comments: [],
  createdAt: '2026-12-28T10:05:00Z',
  updatedAt: '2026-12-28T11:00:00Z',
  filePath: 'tickets/DOCN-002.md',
};

const SNAPSHOT: BoardSnapshot = {
  config: {
    version: 1,
    projectKey: 'DOCN',
    nextNumber: 3,
    defaultBranchPrefix: 'feat/',
    columns: [
      { id: 'todo', name: 'À faire', category: 'todo', color: '#3b82f6', wipLimit: null, order: 0 },
      { id: 'in_progress', name: 'En cours', category: 'in_progress', color: '#f59e0b', wipLimit: 3, order: 1 },
      { id: 'done', name: 'Terminé', category: 'done', color: '#10b981', wipLimit: null, order: 2 },
    ],
    labels: [
      { name: 'frontend', color: '#3b82f6' },
      { name: 'bug', color: '#ef4444' },
    ],
    sprints: [],
  },
  storageMode: 'repo',
  boardDir: '/tmp/docnook/.nooki',
  tickets: [TICKET_1, TICKET_2],
  stats: {
    total: 2,
    byStatus: { todo: 1, in_progress: 1, done: 0 },
    blockedCount: 1,
    lockedCount: 1,
    readyCount: 1,
  },
};

const DETAIL_1: TicketDetail = {
  ticket: TICKET_1,
  blockers: [],
  children: [],
  isBlocked: false,
};

const mockApi = vi.hoisted(() => ({
  ticketsGetBoard: vi.fn(),
  ticketsGetOne: vi.fn(),
  ticketsCreate: vi.fn(),
  ticketsUpdate: vi.fn(),
  ticketsMove: vi.fn(),
  ticketsReorderColumn: vi.fn(),
  ticketsDelete: vi.fn(),
  ticketsReleaseLock: vi.fn(),
  ticketsAddComment: vi.fn(),
  ticketsUpdateBoardConfig: vi.fn(),
  ticketsSetStorageMode: vi.fn(),
  ticketsAddToGitignore: vi.fn(),
  ticketsGetAgentSkill: vi.fn(),
  ticketsInstallAgentSkill: vi.fn(),
  ticketsBuildAgentPrompt: vi.fn(),
  gitCreateBranch: vi.fn(),
}));

vi.mock('@/lib/tauri', () => ({
  api: mockApi,
}));

describe('TicketsWorkspace', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.ticketsGetBoard.mockResolvedValue(SNAPSHOT);
    mockApi.ticketsGetOne.mockResolvedValue(DETAIL_1);
    mockApi.ticketsUpdate.mockResolvedValue({ ...TICKET_1 });
    mockApi.ticketsBuildAgentPrompt.mockResolvedValue('Implement DOCN-001 via MCP');
    mockApi.ticketsInstallAgentSkill.mockResolvedValue('.agents/skills/nooki-tickets/SKILL.md');
    mockApi.ticketsCreate.mockResolvedValue({
      ...TICKET_1,
      id: 'DOCN-003',
      number: 3,
      title: 'Nouveau quick ticket',
    });
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  function renderWorkspace(onToast = vi.fn()) {
    return render(
      <DragDropProvider>
        <TicketsWorkspace
          space={SAMPLE_SPACE}
          locale="fr"
          refreshSignal={0}
          onConfigChanged={vi.fn()}
          onToast={onToast}
        />
      </DragDropProvider>
    );
  }

  it('renders columns, tickets, lock badges, and filters by search', async () => {
    renderWorkspace();
    expect(await screen.findByText('Implémenter le tableau Kanban')).toBeInTheDocument();
    expect(screen.getByText('Corriger le focus clavier')).toBeInTheDocument();
    expect(screen.getByText('antigravity')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText('Rechercher clé, titre, label…');
    fireEvent.change(searchInput, { target: { value: 'DOCN-002' } });
    expect(screen.queryByText('Implémenter le tableau Kanban')).not.toBeInTheDocument();
    expect(screen.getByText('Corriger le focus clavier')).toBeInTheDocument();
  });

  it('opens ticket detail drawer and toggles acceptance criterion', async () => {
    renderWorkspace();
    const cardTitle = await screen.findByText('Implémenter le tableau Kanban');
    fireEvent.click(cardTitle);

    expect(await screen.findByRole('dialog', { name: /Détail du ticket DOCN-001/i })).toBeInTheDocument();
    const checkbox = screen.getByRole('checkbox', { name: 'Colonnes visibles' });
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(mockApi.ticketsUpdate).toHaveBeenCalledWith('space-1', 'DOCN-001', {
        toggleCriterionIndex: 0,
      });
    });
  });

  it('copies agent prompt and installs nooki-tickets skill', async () => {
    const onToast = vi.fn();
    renderWorkspace(onToast);
    await screen.findByText('DOCN-001');

    const copyBtn = screen.getByRole('button', { name: /Copier le prompt agent pour DOCN-001/i });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(mockApi.ticketsBuildAgentPrompt).toHaveBeenCalledWith('space-1', 'DOCN-001', 'agent', 'fr');
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('Implement DOCN-001 via MCP');
    });

    fireEvent.click(screen.getByRole('button', { name: /Agents & Skill/i }));
    expect(await screen.findByRole('dialog', { name: /Agents IA & Skill MCP/i })).toBeInTheDocument();
    const installButtons = screen.getAllByRole('button', { name: 'Installer' });
    fireEvent.click(installButtons[0]);

    await waitFor(() => {
      expect(mockApi.ticketsInstallAgentSkill).toHaveBeenCalledWith('space-1', 'agents');
    });
  });

  it('always creates new tickets in Backlog without column selection', async () => {
    renderWorkspace();
    await screen.findByText('À faire');

    // No per-column quick-add button
    expect(screen.queryByRole('button', { name: /Ajouter un ticket/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Nouveau ticket/i }));
    const dialog = await screen.findByRole('dialog', { name: /Créer un nouveau ticket/i });
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByLabelText('Colonne')).not.toBeInTheDocument();
    expect(screen.getByText('→ Backlog')).toBeInTheDocument();

    const titleInput = screen.getByPlaceholderText(/Ajouter le filtrage par sprint/i);
    fireEvent.change(titleInput, { target: { value: 'Nouveau ticket backlog' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer le ticket' }));

    await waitFor(() => {
      expect(mockApi.ticketsCreate).toHaveBeenCalledWith('space-1', {
        title: 'Nouveau ticket backlog',
        ticketType: 'task',
        priority: 'medium',
        description: undefined,
        acceptanceCriteria: undefined,
        labels: undefined,
        sprintId: undefined,
        epicId: undefined,
        storyPoints: undefined,
        dueDate: undefined,
        linkedFiles: undefined,
      });
    });
  });
});
