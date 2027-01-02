import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Copy,
  Flag,
  Kanban,
  List,
  Lock,
  LockOpen,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Terminal as TerminalIcon,
  Trash2,
  Users,
} from 'lucide-react';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { useContextMenu } from '@/context/ContextMenuContext';
import { writeClipboardText } from '@/lib/clipboard';
import {
  applyPatchToSharedTicket,
  buildSharedBoardSnapshot,
  buildSharedTicketDetail,
  createSharedTicketRecord,
  readCachedSharedRights,
  resolveActiveSharedBoard,
  saveSharedRecord,
  type ActiveSharedBoardBinding,
} from '@/components/collaboration/sharedTicketAdapter';
import { local, visibleRecords, type Replica } from '@/components/collaboration/Replica';
import { onCollabSignal, rememberScope, synchronize } from '@/components/collaboration/sync';
import { api } from '@/lib/tauri';
import type {
  BoardColumn,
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
  onOpenCollaboration?: (split?: boolean) => void;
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
  onOpenCollaboration,
  onConfigChanged,
  onToast,
}: TicketsWorkspaceProps) {
  const { openContextMenu } = useContextMenu();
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

  const [sharedBinding, setSharedBinding] = useState<ActiveSharedBoardBinding | null>(null);
  const [sharedReplica, setSharedReplica] = useState<Replica | null>(null);
  const [sharedOnline, setSharedOnline] = useState(false);
  const [sharedSyncing, setSharedSyncing] = useState(false);
  const [sharedTicketLevel, setSharedTicketLevel] = useState<number>(4);

  const syncSharedBoard = useCallback(
    async (binding: ActiveSharedBoardBinding, force = false) => {
      setSharedSyncing(true);
      try {
        const res = await synchronize(binding.scope, binding.device, force);
        const level = res.archived ? (res.rights.ticket ? 1 : 0) : (res.rights.ticket ?? 0);
        setSharedTicketLevel(level);
        setSharedReplica(res.replica);
        setSharedOnline(true);
        setSnapshot(buildSharedBoardSnapshot(res.replica, space.name));
      } catch {
        setSharedOnline(false);
        try {
          const fallback = await local(binding.scope, { type: 'read' });
          setSharedReplica(fallback);
          setSnapshot(buildSharedBoardSnapshot(fallback, space.name));
        } catch (readErr) {
          onToast(String(readErr));
        }
      } finally {
        setSharedSyncing(false);
        setLoading(false);
      }
    },
    [space.name, onToast]
  );

  const loadBoard = useCallback(async () => {
    try {
      const binding = await resolveActiveSharedBoard(space.id);
      setSharedBinding(binding);
      if (binding) {
        const cachedRights = readCachedSharedRights(binding.scope);
        setSharedTicketLevel(cachedRights.ticket ?? 3);
        const localRep = await local(binding.scope, { type: 'read' });
        setSharedReplica(localRep);
        setSnapshot(buildSharedBoardSnapshot(localRep, space.name));
        setLoading(false);
        void syncSharedBoard(binding, false);
        return;
      }
      setSharedReplica(null);
      const snap = await api.ticketsGetBoard(space.id);
      setSnapshot(snap);
    } catch (e) {
      onToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [space.id, space.name, onToast, syncSharedBoard]);

  const loadDetail = useCallback(
    async (ticketId: string) => {
      if (sharedBinding && snapshot) {
        setSelectedDetail(buildSharedTicketDetail(snapshot, ticketId));
        return;
      }
      try {
        const d = await api.ticketsGetOne(space.id, ticketId);
        setSelectedDetail(d);
      } catch {
        setSelectedDetail(null);
      }
    },
    [space.id, sharedBinding, snapshot]
  );

  useEffect(() => {
    void loadBoard();
  }, [loadBoard, refreshSignal]);

  useEffect(() => {
    const onBoardLink = () => void loadBoard();
    window.addEventListener('nooki:board-link', onBoardLink);
    return () => window.removeEventListener('nooki:board-link', onBoardLink);
  }, [loadBoard]);

  useEffect(() => {
    if (!sharedBinding) return;
    const release = rememberScope(sharedBinding.scope, sharedBinding.device);
    const onOnline = () => void syncSharedBoard(sharedBinding, true);
    window.addEventListener('online', onOnline);

    const unlistenPush = onCollabSignal((payload) => {
      if (
        (!payload.project || payload.project === sharedBinding.remoteProjectId) &&
        (!payload.origin || payload.origin === sharedBinding.origin)
      ) {
        void syncSharedBoard(sharedBinding, false);
      }
    });

    const fallbackTimer = window.setInterval(() => {
      void syncSharedBoard(sharedBinding, false);
    }, 30000);

    return () => {
      release();
      window.removeEventListener('online', onOnline);
      unlistenPush();
      window.clearInterval(fallbackTimer);
    };
  }, [sharedBinding, syncSharedBoard]);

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

  const applySharedMutation = async (
    mutateFn: (replica: Replica, records: ReturnType<typeof visibleRecords>) => Promise<Replica>
  ) => {
    if (!sharedBinding) return;
    const current = sharedReplica ?? (await local(sharedBinding.scope, { type: 'read' }));
    const nextRep = await mutateFn(current, visibleRecords(current));
    setSharedReplica(nextRep);
    const nextSnap = buildSharedBoardSnapshot(nextRep, space.name);
    setSnapshot(nextSnap);
    if (selectedId) {
      setSelectedDetail(buildSharedTicketDetail(nextSnap, selectedId));
    }
    void syncSharedBoard(sharedBinding, false);
  };

  const handleCreate = async (input: CreateTicketInput) => {
    if (sharedBinding) {
      if (sharedTicketLevel < 3) {
        onToast('Droits insuffisants pour créer un ticket partagé');
        return;
      }
      try {
        const rec = createSharedTicketRecord(input);
        await applySharedMutation((rep) => saveSharedRecord(sharedBinding.scope, rep, rec));
        onToast('Ticket partagé créé dans le Backlog');
      } catch (e) {
        onToast(String(e));
      }
      return;
    }
    try {
      const created = await api.ticketsCreate(space.id, input);
      onToast(`Ticket ${created.id} créé dans le Backlog`);
      await loadBoard();
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleUpdate = async (ticketId: string, patch: UpdateTicketInput) => {
    if (sharedBinding) {
      if (sharedTicketLevel < 3) {
        onToast('Droits insuffisants pour modifier ce ticket partagé');
        return;
      }
      try {
        await applySharedMutation(async (rep, records) => {
          const existing = records.find((r) => r.kind === 'ticket' && r.id === ticketId);
          if (!existing) throw new Error('Ticket partagé introuvable');
          return saveSharedRecord(
            sharedBinding.scope,
            rep,
            applyPatchToSharedTicket(existing, patch)
          );
        });
      } catch (e) {
        onToast(String(e));
      }
      return;
    }
    try {
      await api.ticketsUpdate(space.id, ticketId, patch);
      await loadBoard();
      if (selectedId === ticketId) await loadDetail(ticketId);
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleMove = async (ticketId: string, targetStatus: string) => {
    if (sharedBinding) {
      if (sharedTicketLevel < 3) {
        onToast('Droits insuffisants pour déplacer ce ticket');
        return;
      }
      const targetCol = snapshot?.config.columns.find((c) => c.id === targetStatus);
      const currentInCol =
        snapshot?.tickets.filter((t) => t.status === targetStatus && t.id !== ticketId).length ?? 0;
      if (targetCol?.wipLimit && currentInCol >= targetCol.wipLimit) {
        onToast(`Colonne « ${targetCol.name} » pleine (limite WIP ${targetCol.wipLimit})`);
        return;
      }
      await handleUpdate(ticketId, { status: targetStatus });
      return;
    }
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

    if (sharedBinding) {
      if (sharedTicketLevel < 3) return;
      void applySharedMutation(async (rep, records) => {
        let next = rep;
        for (let i = 0; i < orderedIds.length; i++) {
          const rec = records.find((r) => r.kind === 'ticket' && r.id === orderedIds[i]);
          if (!rec) continue;
          const wantedOrder = String((i + 1) * 10);
          if (rec.fields.status !== targetColumnId || rec.fields.order !== wantedOrder) {
            next = await saveSharedRecord(sharedBinding.scope, next, {
              ...rec,
              fields: { ...rec.fields, status: targetColumnId, order: wantedOrder },
            });
          }
        }
        return next;
      }).catch((e) => onToast(String(e)));
      return;
    }

    void api
      .ticketsReorderColumn(space.id, targetColumnId, orderedIds)
      .then(() => loadBoard())
      .catch((e) => onToast(String(e)));
  };

  const handleDelete = async (ticketId: string) => {
    if (sharedBinding) {
      if (sharedTicketLevel < 3) {
        onToast('Droits insuffisants pour supprimer ce ticket');
        return;
      }
      try {
        await applySharedMutation(async (rep, records) => {
          const existing = records.find((r) => r.kind === 'ticket' && r.id === ticketId);
          if (!existing) return rep;
          return saveSharedRecord(sharedBinding.scope, rep, { ...existing, deleted: true });
        });
        setSelectedDetail(null);
        onToast('Ticket partagé supprimé');
      } catch (e) {
        onToast(String(e));
      }
      return;
    }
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
    if (sharedBinding) return;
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
    if (sharedBinding) {
      if (sharedTicketLevel < 2) {
        onToast('Droits insuffisants pour commenter');
        return;
      }
      try {
        await applySharedMutation((rep) =>
          saveSharedRecord(sharedBinding.scope, rep, {
            id: crypto.randomUUID(),
            kind: 'comment',
            revision: 0,
            deleted: false,
            fields: {
              title: body.trim().slice(0, 32000),
              parent: ticketId,
              module: 'ticket',
            },
          })
        );
      } catch (e) {
        onToast(String(e));
      }
      return;
    }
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
    if (sharedBinding) {
      const ref = ticket.displayKey ?? ticket.id;
      const prompt = `Implémente le ticket partagé ${ref} (« ${ticket.title} »).\n\n${ticket.description || ''}`.trim();
      await navigator.clipboard.writeText(prompt);
      onToast(`Prompt copié pour ${ref} ✨`);
      return;
    }
    try {
      const prompt = await api.ticketsBuildAgentPrompt(space.id, ticket.id, agent, locale);
      await navigator.clipboard.writeText(prompt);
      onToast(`Prompt agent copié pour ${ticket.id} ✨`);
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleSaveBoardConfig = async (next: BoardConfig) => {
    if (sharedBinding) {
      if (sharedTicketLevel < 4) {
        onToast('Gestion des colonnes et sprints réservée aux responsables du projet');
        return;
      }
      try {
        await applySharedMutation(async (rep, records) => {
          let cur = rep;
          for (const col of next.columns) {
            const cid = `column:${col.id}`;
            const prevCol = records.find((r) => r.id === cid);
            const limitStr = String(col.id === 'backlog' ? 0 : (col.wipLimit ?? 0));
            if (!prevCol || prevCol.fields.title !== col.name || prevCol.fields.limit !== limitStr) {
              cur = await saveSharedRecord(sharedBinding.scope, cur, {
                id: cid,
                kind: 'column',
                revision: prevCol?.revision ?? 0,
                deleted: false,
                fields: { ...(prevCol?.fields ?? {}), title: col.name, limit: limitStr },
              });
            }
          }
          return cur;
        });
        onToast('Colonnes partagées mises à jour');
      } catch (e) {
        onToast(String(e));
      }
      return;
    }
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

  const sharedPendingCount = sharedReplica?.pending.length ?? 0;
  const sharedConflictCount =
    sharedReplica?.pending.filter((p) => p.blocked?.status === 'conflict').length ?? 0;

  const openTicketContextMenu = (e: React.MouseEvent, ticket: Ticket) => {
    const orderedCols = [...snapshot.config.columns].sort((a, b) => a.order - b.order);
    const displayKey = ticket.displayKey ?? ticket.id;

    const moveItems: ContextMenuItem[] = orderedCols.map((col) => ({
      type: 'item',
      id: `move-${col.id}`,
      label: col.name,
      checked: ticket.status === col.id,
      onSelect: () => void handleMove(ticket.id, col.id),
    }));

    const prioItems: ContextMenuItem[] = TICKET_PRIORITIES.map((p) => ({
      type: 'item',
      id: `prio-${p}`,
      label: locale === 'fr' ? TICKET_PRIORITY_META[p].label : TICKET_PRIORITY_META[p].labelEn,
      checked: ticket.priority === p,
      onSelect: () => void handleUpdate(ticket.id, { priority: p }),
    }));

    const items: ContextMenuItem[] = [
      { type: 'label', label: `${displayKey} · ${ticket.title}` },
      {
        type: 'item',
        id: 'open-ticket',
        label: 'Ouvrir le ticket',
        icon: <Kanban className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
        onSelect: () => void loadDetail(ticket.id),
      },
      {
        type: 'submenu',
        id: 'move-ticket',
        label: 'Déplacer vers…',
        icon: <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />,
        items: moveItems,
      },
      {
        type: 'submenu',
        id: 'priority-ticket',
        label: 'Changer la priorité',
        icon: <Flag className="w-3.5 h-3.5" aria-hidden="true" />,
        items: prioItems,
      },
      { type: 'separator' },
      {
        type: 'item',
        id: 'copy-key',
        label: `Copier la clé (${displayKey})`,
        icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => {
          void writeClipboardText(displayKey)
            .then(() => onToast(`Clé ${displayKey} copiée`))
            .catch(() => {});
        },
      },
      {
        type: 'item',
        id: 'copy-prompt',
        label: 'Copier le prompt agent MCP',
        icon: <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
        onSelect: () => void handleCopyPrompt(ticket),
      },
      ...(onPrepareInTerminal
        ? [
            {
              type: 'item' as const,
              id: 'prep-terminal',
              label: 'Préparer dans le Terminal',
              icon: <TerminalIcon className="w-3.5 h-3.5" aria-hidden="true" />,
              onSelect: () => {
                void api
                  .ticketsBuildAgentPrompt(space.id, ticket.id, 'agent', locale)
                  .then((prompt) =>
                    onPrepareInTerminal({
                      title: `${displayKey} · ${ticket.title}`,
                      text: prompt,
                      execute: false,
                    })
                  )
                  .catch((err) => onToast(String(err)));
              },
            },
          ]
        : []),
      ...(ticket.agentLock
        ? [
            {
              type: 'item' as const,
              id: 'release-lock',
              label: `Libérer le verrou (${ticket.agentLock.agent})`,
              icon: <LockOpen className="w-3.5 h-3.5" aria-hidden="true" />,
              tone: 'warning' as const,
              onSelect: () => void handleReleaseLock(ticket.id),
            },
          ]
        : []),
      { type: 'separator' },
      {
        type: 'item',
        id: 'delete-ticket',
        label: 'Supprimer le ticket',
        icon: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
        tone: 'danger',
        onSelect: () => {
          void confirmDialog(`Supprimer définitivement le ticket ${displayKey} ?`).then((ok) => {
            if (ok) void handleDelete(ticket.id);
          });
        },
      },
    ];

    openContextMenu(e, items, { ariaLabel: `Actions du ticket ${displayKey}` });
  };

  const openColumnContextMenu = (e: React.MouseEvent, column: BoardColumn) => {
    const items: ContextMenuItem[] = [
      { type: 'label', label: column.name },
      {
        type: 'item',
        id: 'new-ticket',
        label: 'Nouveau ticket…',
        icon: <Plus className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
        shortcut: 'N',
        onSelect: () => setCreateOpen(true),
      },
      {
        type: 'item',
        id: 'board-settings',
        label: 'Paramètres du tableau…',
        icon: <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />,
        onSelect: () => setSettingsOpen(true),
      },
    ];
    openContextMenu(e, items, { ariaLabel: `Actions de la colonne ${column.name}` });
  };

  return (
    <div className="relative flex-1 h-full flex flex-col min-w-0 overflow-hidden bg-[var(--bg-canvas)]">
      {sharedBinding && (
        <div
          className="px-5 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
          style={{
            backgroundColor: sharedConflictCount
              ? 'color-mix(in srgb, var(--status-danger) 10%, var(--bg-surface))'
              : 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
            <span className="font-semibold text-[var(--text-primary)]">
              Kanban d&apos;équipe synchronisé
            </span>
            <span className="text-[var(--text-muted)] truncate hidden sm:inline">
              · {sharedBinding.origin}
            </span>
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium"
              style={{
                backgroundColor: sharedConflictCount
                  ? 'color-mix(in srgb, var(--status-danger) 18%, transparent)'
                  : !sharedOnline
                    ? 'color-mix(in srgb, var(--status-warning) 18%, transparent)'
                    : 'color-mix(in srgb, var(--status-success) 18%, transparent)',
                color: sharedConflictCount
                  ? 'var(--status-danger)'
                  : !sharedOnline
                    ? 'var(--status-warning)'
                    : 'var(--status-success)',
              }}
            >
              {sharedConflictCount > 0 ? (
                <>
                  <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                  {sharedConflictCount} conflit(s) à arbitrer
                </>
              ) : !sharedOnline ? (
                `Hors ligne · ${sharedPendingCount} en attente`
              ) : sharedPendingCount > 0 ? (
                `${sharedPendingCount} envoi(s) en cours`
              ) : (
                'Synchronisé en temps réel'
              )}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={sharedSyncing}
              onClick={() => void syncSharedBoard(sharedBinding, true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium hover:bg-[var(--bg-surface)] cursor-pointer disabled:opacity-50"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <RefreshCw
                className={`w-3 h-3 ${sharedSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Synchroniser</span>
            </button>
            {onOpenCollaboration && (
              <button
                type="button"
                onClick={(e) => onOpenCollaboration(e.altKey)}
                title="Ouvrir la vue Équipe (⌥+clic pour scinder côte à côte)"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                style={{
                  backgroundColor: sharedConflictCount
                    ? 'var(--status-danger)'
                    : 'var(--accent-soft)',
                  color: sharedConflictCount ? '#ffffff' : 'var(--accent)',
                }}
              >
                <span>{sharedConflictCount ? 'Arbitrer dans Équipe' : 'Vue Équipe'}</span>
              </button>
            )}
          </div>
        </div>
      )}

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
          onContextMenuTicket={openTicketContextMenu}
          onContextMenuColumn={openColumnContextMenu}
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
          onContextMenuTicket={openTicketContextMenu}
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
