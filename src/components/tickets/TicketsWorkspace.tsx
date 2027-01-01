import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Kanban,
  List,
  Lock,
  Plus,
  Search,
  Settings2,
} from 'lucide-react';
import { api } from '@/lib/tauri';
import type {
  BoardConfig,
  BoardSnapshot,
  CreateTicketInput,
  Locale,
  SpaceEntry,
  Ticket,
  TicketDetail,
  TicketPriority,
  TicketStorageMode,
  TicketType,
  UpdateTicketInput,
} from '@/types';
import { AgentSkillModal } from './AgentSkillModal';
import { BoardSettingsModal } from './BoardSettingsModal';
import { CreateTicketModal } from './CreateTicketModal';
import { KanbanBoard } from './KanbanBoard';
import { TicketDetailDrawer } from './TicketDetailDrawer';
import { TicketListView } from './TicketListView';
import {
  isTicketBlocked,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_META,
  TICKET_TYPE_META,
  TICKET_TYPES,
} from './ticketMeta';

interface TicketsWorkspaceProps {
  space: SpaceEntry;
  locale: Locale;
  bridgeMode?: boolean;
  refreshSignal: number;
  initialTicketId?: string | null;
  onConsumeInitialTicket?: () => void;
  onOpenTerminal?: () => void;
  onPrepareInTerminal?: (draft: { title: string; text: string; execute?: boolean }) => void;
  onOpenGit?: () => void;
  onConfigChanged: () => void;
  onToast: (msg: string) => void;
}

export function TicketsWorkspace({
  space,
  locale,
  bridgeMode = true,
  refreshSignal,
  initialTicketId,
  onConsumeInitialTicket,
  onOpenTerminal,
  onPrepareInTerminal,
  onOpenGit,
  onConfigChanged,
  onToast,
}: TicketsWorkspaceProps) {
  const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [search, setSearch] = useState('');
  const [sprintFilter, setSprintFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<TicketType | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<TicketPriority | 'all'>('all');
  const [labelFilter, setLabelFilter] = useState<string>('all');
  const [readyOnly, setReadyOnly] = useState(false);

  const [selectedDetail, setSelectedDetail] = useState<TicketDetail | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [skillOpen, setSkillOpen] = useState(false);

  const loadBoard = useCallback(async () => {
    try {
      const snap = await api.ticketsGetBoard(space.id);
      setSnapshot(snap);
    } catch (e) {
      onToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [space.id, onToast]);

  const loadDetail = useCallback(
    async (ticketId: string) => {
      try {
        const d = await api.ticketsGetOne(space.id, ticketId);
        setSelectedDetail(d);
      } catch {
        setSelectedDetail(null);
      }
    },
    [space.id]
  );

  useEffect(() => {
    void loadBoard();
  }, [loadBoard, refreshSignal]);

  // Keep open drawer synchronized when refreshed externally (e.g. via MCP agent)
  const selectedId = selectedDetail?.ticket.id ?? null;
  useEffect(() => {
    if (selectedId) {
      void loadDetail(selectedId);
    }
  }, [selectedId, refreshSignal, loadDetail]);

  // Open ticket jumped from Cmd+K universal search
  useEffect(() => {
    if (initialTicketId) {
      void loadDetail(initialTicketId);
      onConsumeInitialTicket?.();
    }
  }, [initialTicketId, loadDetail, onConsumeInitialTicket]);

  // Keyboard shortcut: `N` opens Create Ticket modal when not inside an input
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() !== 'n') return;
      const tag = (document.activeElement?.tagName ?? '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if ((document.activeElement as HTMLElement | null)?.isContentEditable) return;
      if (createOpen || settingsOpen || skillOpen || selectedDetail) return;
      e.preventDefault();
      setCreateOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [createOpen, settingsOpen, skillOpen, selectedDetail]);

  const allTicketsMap = useMemo(() => {
    const map = new Map<string, Ticket>();
    for (const t of snapshot?.tickets ?? []) {
      map.set(t.id.toUpperCase(), t);
    }
    return map;
  }, [snapshot?.tickets]);

  const filteredTickets = useMemo(() => {
    if (!snapshot) return [];
    const q = search.trim().toLowerCase();
    const todoCols = new Set(
      snapshot.config.columns.filter((c) => c.category === 'todo').map((c) => c.id)
    );
    return snapshot.tickets.filter((t) => {
      if (sprintFilter === '__backlog__' && t.sprintId) return false;
      if (sprintFilter !== 'all' && sprintFilter !== '__backlog__' && t.sprintId !== sprintFilter) {
        return false;
      }
      if (typeFilter !== 'all' && t.ticketType !== typeFilter) return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      if (labelFilter !== 'all' && !t.labels.includes(labelFilter)) return false;
      if (readyOnly) {
        if (!todoCols.has(t.status) || t.agentLock || isTicketBlocked(t, allTicketsMap, snapshot.config)) {
          return false;
        }
      }
      if (q) {
        const hay = `${t.id} ${t.title} ${t.description} ${t.labels.join(' ')} ${t.assignee ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot, sprintFilter, typeFilter, priorityFilter, labelFilter, readyOnly, search, allTicketsMap]);

  const handleCreate = async (input: CreateTicketInput) => {
    try {
      const created = await api.ticketsCreate(space.id, input);
      onToast(`Ticket ${created.id} créé dans le Backlog`);
      await loadBoard();
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleUpdate = async (ticketId: string, patch: UpdateTicketInput) => {
    try {
      await api.ticketsUpdate(space.id, ticketId, patch);
      await loadBoard();
      if (selectedId === ticketId) await loadDetail(ticketId);
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleMove = async (ticketId: string, targetStatus: string) => {
    try {
      const res = await api.ticketsMove(space.id, ticketId, targetStatus);
      if (res.wipWarning) onToast(res.wipWarning);
      await loadBoard();
      if (selectedId === ticketId) await loadDetail(ticketId);
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleDropToColumn = (draggedTicketId: string, targetColumnId: string) => {
    const dragged = allTicketsMap.get(draggedTicketId.toUpperCase());
    if (!dragged || dragged.status === targetColumnId) return;
    void handleMove(draggedTicketId, targetColumnId);
  };

  const handleDropOnCard = (
    draggedTicketId: string,
    targetTicketId: string,
    targetColumnId: string,
    position: 'before' | 'after'
  ) => {
    if (!snapshot) return;
    const colTickets = snapshot.tickets
      .filter((t) => t.status === targetColumnId && t.id !== draggedTicketId)
      .sort((a, b) => a.order - b.order || a.number - b.number);
    const targetIdx = colTickets.findIndex((t) => t.id === targetTicketId);
    const insertIdx = targetIdx === -1 ? colTickets.length : position === 'after' ? targetIdx + 1 : targetIdx;
    const orderedIds = colTickets.map((t) => t.id);
    orderedIds.splice(insertIdx, 0, draggedTicketId);

    void api
      .ticketsReorderColumn(space.id, targetColumnId, orderedIds)
      .then(() => loadBoard())
      .catch((e) => onToast(String(e)));
  };

  const handleDelete = async (ticketId: string) => {
    try {
      await api.ticketsDelete(space.id, ticketId);
      setSelectedDetail(null);
      onToast(`Ticket ${ticketId} supprimé`);
      await loadBoard();
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleReleaseLock = async (ticketId: string) => {
    try {
      await api.ticketsReleaseLock(space.id, ticketId, 'Libéré depuis l’UI');
      onToast(`Verrou libéré sur ${ticketId}`);
      await loadBoard();
      if (selectedId === ticketId) await loadDetail(ticketId);
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleAddComment = async (ticketId: string, body: string) => {
    try {
      await api.ticketsAddComment(space.id, ticketId, {
        body,
        author: 'human',
        authorKind: 'human',
        kind: 'comment',
      });
      await loadBoard();
      if (selectedId === ticketId) await loadDetail(ticketId);
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleCopyPrompt = async (ticket: Ticket, agent = 'agent') => {
    try {
      const prompt = await api.ticketsBuildAgentPrompt(space.id, ticket.id, agent, locale);
      await navigator.clipboard.writeText(prompt);
      onToast(`Prompt agent copié pour ${ticket.id} ✨`);
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleSaveBoardConfig = async (next: BoardConfig) => {
    try {
      await api.ticketsUpdateBoardConfig(space.id, next);
      onToast('Paramètres du board mis à jour');
      await loadBoard();
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleChangeStorageMode = async (mode: TicketStorageMode, addToGitignore: boolean) => {
    try {
      await api.ticketsSetStorageMode(space.id, mode, addToGitignore);
      onConfigChanged();
      await loadBoard();
      onToast(
        mode === 'private'
          ? 'Tickets migrés en mode privé hors-Git'
          : 'Tickets migrés dans .nooki/'
      );
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleAddToGitignore = async () => {
    try {
      const added = await api.ticketsAddToGitignore(space.id);
      onToast(added ? '.nooki/ ajouté au .gitignore' : '.nooki/ est déjà dans .gitignore');
    } catch (e) {
      onToast(String(e));
    }
  };

  if (loading || !snapshot) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-[var(--text-muted)]">
        Chargement du tableau Kanban…
      </div>
    );
  }

  return (
    <div className="relative flex-1 h-full flex flex-col min-w-0 overflow-hidden bg-[var(--bg-canvas)]">
      {/* Toolbar */}
      <div
        className="px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2.5 shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            className="px-2 py-1 rounded-lg font-mono text-[11px] font-bold"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            {snapshot.config.projectKey}
          </span>

          {snapshot.storageMode === 'private' && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--status-warning) 16%, transparent)',
                color: 'var(--status-warning)',
              }}
              title={snapshot.boardDir}
            >
              <Lock className="w-2.5 h-2.5" />
              Privé hors-Git
            </span>
          )}

          {/* View toggle */}
          <div
            className="inline-flex p-0.5 rounded-lg border text-[11px]"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                viewMode === 'kanban'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Kanban className="w-3 h-3" />
              Kanban
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <List className="w-3 h-3" />
              Backlog
            </button>
          </div>

          <div className="relative">
            <Search className="w-3 h-3 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher clé, titre, label…"
              className="pl-7 pr-2.5 py-1 rounded-lg border text-[11.5px] bg-[var(--bg-canvas)] outline-none w-44"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>

          {snapshot.config.sprints.length > 0 && (
            <select
              aria-label="Filtrer par sprint"
              value={sprintFilter}
              onChange={(e) => setSprintFilter(e.target.value)}
              className="px-2 py-1 rounded-lg border text-[11.5px] bg-[var(--bg-canvas)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <option value="all">Tous les sprints</option>
              <option value="__backlog__">Backlog seul</option>
              {snapshot.config.sprints.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Filtrer par type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TicketType | 'all')}
            className="nooki-pane-hide-narrow px-2 py-1 rounded-lg border text-[11.5px] bg-[var(--bg-canvas)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <option value="all">Tous types</option>
            {TICKET_TYPES.map((tt) => (
              <option key={tt} value={tt}>
                {locale === 'fr' ? TICKET_TYPE_META[tt].label : TICKET_TYPE_META[tt].labelEn}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrer par priorité"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TicketPriority | 'all')}
            className="nooki-pane-hide-narrow px-2 py-1 rounded-lg border text-[11.5px] bg-[var(--bg-canvas)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <option value="all">Priorité</option>
            {TICKET_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {locale === 'fr' ? TICKET_PRIORITY_META[p].label : TICKET_PRIORITY_META[p].labelEn}
              </option>
            ))}
          </select>

          {snapshot.config.labels.length > 0 && (
            <select
              aria-label="Filtrer par label"
              value={labelFilter}
              onChange={(e) => setLabelFilter(e.target.value)}
              className="nooki-pane-hide-narrow px-2 py-1 rounded-lg border text-[11.5px] bg-[var(--bg-canvas)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <option value="all">Label</option>
              {snapshot.config.labels.map((l) => (
                <option key={l.name} value={l.name}>
                  {l.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setReadyOnly((v) => !v)}
            className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer ${
              readyOnly
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-transparent'
                : 'text-[var(--text-secondary)] bg-[var(--bg-canvas)]'
            }`}
            style={{ borderColor: readyOnly ? 'transparent' : 'var(--border-subtle)' }}
            title="Afficher uniquement les tickets non bloqués et non verrouillés dans À faire"
          >
            Prêts ({snapshot.stats.readyCount})
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setSkillOpen(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Bot className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Agents & Skill</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Paramètres du board"
            title="Paramètres du board & mode de stockage"
            className="w-8 h-8 rounded-xl border flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11.5px] font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
            title="Nouveau ticket (N)"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Nouveau ticket</span>
          </button>
        </div>
      </div>

      {/* Board / List body */}
      {viewMode === 'kanban' ? (
        <KanbanBoard
          spaceId={space.id}
          config={snapshot.config}
          tickets={filteredTickets}
          allTicketsMap={allTicketsMap}
          selectedTicketId={selectedId}
          onSelectTicket={(id) => void loadDetail(id)}
          onCopyPrompt={(t) => void handleCopyPrompt(t)}
          onDropToColumn={handleDropToColumn}
          onDropOnCard={handleDropOnCard}
        />
      ) : (
        <TicketListView
          config={snapshot.config}
          tickets={filteredTickets}
          allTicketsMap={allTicketsMap}
          selectedTicketId={selectedId}
          onSelectTicket={(id) => void loadDetail(id)}
          onChangeStatus={(id, st) => void handleMove(id, st)}
          onChangePriority={(id, pr) => void handleUpdate(id, { priority: pr })}
          onCopyPrompt={(t) => void handleCopyPrompt(t)}
        />
      )}

      {/* Detail Drawer */}
      {selectedDetail && (
        <TicketDetailDrawer
          spaceId={space.id}
          detail={selectedDetail}
          config={snapshot.config}
          allTickets={snapshot.tickets}
          locale={locale}
          bridgeMode={bridgeMode}
          onClose={() => setSelectedDetail(null)}
          onUpdate={handleUpdate}
          onMove={handleMove}
          onDelete={handleDelete}
          onReleaseLock={handleReleaseLock}
          onAddComment={handleAddComment}
          onSelectTicket={(id) => void loadDetail(id)}
          onCopyPrompt={handleCopyPrompt}
          onOpenTerminal={onOpenTerminal}
          onPrepareInTerminal={onPrepareInTerminal}
          onOpenGit={onOpenGit}
          onToast={onToast}
        />
      )}

      {/* Create Ticket Modal */}
      <CreateTicketModal
        open={createOpen}
        config={snapshot.config}
        allTickets={snapshot.tickets}
        locale={locale}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreate}
      />

      {/* Board Settings Modal */}
      <BoardSettingsModal
        open={settingsOpen}
        config={snapshot.config}
        storageMode={snapshot.storageMode}
        boardDir={snapshot.boardDir}
        onClose={() => setSettingsOpen(false)}
        onSaveConfig={handleSaveBoardConfig}
        onChangeStorageMode={handleChangeStorageMode}
        onAddToGitignore={handleAddToGitignore}
      />

      {/* Agent Skill Modal */}
      <AgentSkillModal
        open={skillOpen}
        spaceId={space.id}
        projectPath={space.path}
        locale={locale}
        onClose={() => setSkillOpen(false)}
        onToast={onToast}
      />
    </div>
  );
}
