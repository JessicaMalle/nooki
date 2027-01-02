import { invoke } from '@tauri-apps/api/core';
import type {
  AcceptanceCriterion,
  BoardColumn,
  BoardConfig,
  BoardSnapshot,
  BoardSprint,
  ColumnCategory,
  CreateTicketInput,
  Ticket,
  TicketComment,
  TicketDetail,
  TicketPriority,
  TicketType,
  UpdateTicketInput,
} from '@/types';
import { local, visibleRecords, type Replica, type Scope, type SharedRecord } from './Replica';
import { workflow } from './Planning';
import type { Connection, Rights } from './Teams';

export interface ActiveSharedBoardBinding {
  scope: Scope;
  device: string;
  origin: string;
  remoteProjectId: string;
  user: string;
}

const VALID_TYPES = new Set<TicketType>(['epic', 'story', 'task', 'bug', 'chore']);
const VALID_PRIORITIES = new Set<TicketPriority>(['urgent', 'high', 'medium', 'low']);

const COLUMN_COLORS: Record<ColumnCategory, string> = {
  todo: '#64748b',
  in_progress: '#7c3aed',
  done: '#10b981',
};

function inferColumnCategory(colId: string, index: number, total: number): ColumnCategory {
  if (colId === 'done' || colId.includes('done') || colId.includes('termin')) return 'done';
  if (colId === 'backlog' || colId === 'todo') return 'todo';
  if (colId === 'doing' || colId.includes('prog') || colId.includes('rev')) return 'in_progress';
  if (index === 0) return 'todo';
  if (index === total - 1 && total > 1) return 'done';
  return 'in_progress';
}

function parseCriteria(raw: string | undefined): AcceptanceCriterion[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.text === 'string')
      .map((item) => ({ text: String(item.text), done: Boolean(item.done) }));
  } catch {
    return [];
  }
}

function parseCsv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseTicketNumber(rawNumber: string | undefined, fallbackIndex: number): number {
  if (!rawNumber) return fallbackIndex + 1;
  const digits = rawNumber.replace(/\D+/g, '');
  const parsed = Number(digits);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackIndex + 1;
}

/**
 * Resolves whether the local project space has switched its authoritative Kanban board
 * to a shared Nooki Collaboration project on this device.
 */
export async function resolveActiveSharedBoard(
  spaceId: string
): Promise<ActiveSharedBoardBinding | null> {
  try {
    const target = await invoke<[string, string] | null>('collaboration_board', {
      spaceId,
      operation: 'read',
      scope: ['', '', ''],
    });
    if (!target) return null;
    const [origin, remoteProjectId] = target;
    const rawConn = localStorage.getItem('nooki.team.' + spaceId);
    if (rawConn) {
      const conn = JSON.parse(rawConn) as Connection | null;
      if (conn && conn.origin === origin && conn.device && conn.user) {
        return {
          scope: [origin, conn.user, remoteProjectId],
          device: conn.device,
          origin,
          remoteProjectId,
          user: conn.user,
        };
      }
    }
    // Fallback: look up any remembered sync scope matching [origin, *, remoteProjectId]
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith('nooki.sync.')) continue;
      const device = localStorage.getItem(key);
      if (!device) continue;
      const parsed = JSON.parse(key.slice('nooki.sync.'.length)) as unknown;
      if (
        Array.isArray(parsed) &&
        parsed.length === 3 &&
        parsed[0] === origin &&
        parsed[2] === remoteProjectId &&
        typeof parsed[1] === 'string'
      ) {
        return {
          scope: [origin, parsed[1], remoteProjectId],
          device,
          origin,
          remoteProjectId,
          user: parsed[1],
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function readCachedSharedRights(scope: Scope): Rights {
  try {
    return JSON.parse(localStorage.getItem(JSON.stringify(scope) + '.rights') ?? '{}') as Rights;
  } catch {
    return {};
  }
}

/**
 * Projects a Nooki Collaboration `Replica` into a full `BoardSnapshot` so `TicketsWorkspace`
 * renders shared tickets with the exact same Kanban drag-and-drop, filters, WIP badges, and drawer.
 */
export function buildSharedBoardSnapshot(
  replica: Replica,
  projectName: string
): BoardSnapshot {
  const records = visibleRecords(replica);
  const { columns: colMap, limits, sprints: sprintRecords } = workflow(records);

  const colEntries = Object.entries(colMap);
  const columns: BoardColumn[] = colEntries.map(([id, name], index) => {
    const category = inferColumnCategory(id, index, colEntries.length);
    const lim = limits[id] ?? 0;
    return {
      id,
      name,
      category,
      color: COLUMN_COLORS[category],
      wipLimit: lim > 0 ? lim : null,
      order: index,
    };
  });

  const sprints: BoardSprint[] = sprintRecords.map((s) => ({
    id: s.id,
    name: s.fields.title || s.id,
    goal: s.fields.goal ?? '',
    status:
      s.fields.state === 'closed'
        ? 'completed'
        : s.fields.state === 'active'
          ? 'active'
          : 'planned',
    startDate: s.fields.startDate || null,
    endDate: s.fields.endDate || null,
  }));

  const pendingByEntity = new Map<
    string,
    { pending: boolean; conflict: boolean }
  >();
  for (const p of replica.pending) {
    if (p.blocked?.status === 'rejected') continue;
    const prev = pendingByEntity.get(p.change.edit.id) ?? { pending: false, conflict: false };
    pendingByEntity.set(p.change.edit.id, {
      pending: true,
      conflict: prev.conflict || p.blocked?.status === 'conflict',
    });
  }

  const commentsByTicket = new Map<string, TicketComment[]>();
  for (const r of records) {
    if (r.kind !== 'comment' || r.fields.module !== 'ticket' || !r.fields.parent) continue;
    const list = commentsByTicket.get(r.fields.parent) ?? [];
    list.push({
      id: r.id,
      author: r.fields.author || 'membre',
      authorKind: r.fields.authorKind === 'agent' ? 'agent' : 'human',
      kind: 'comment',
      body: r.fields.title || '',
      createdAt: r.fields.createdAt || '',
      filesChanged: [],
      commits: [],
    });
    commentsByTicket.set(r.fields.parent, list);
  }

  const labelSet = new Set<string>();
  const ticketRecords = records.filter((r) => r.kind === 'ticket');

  const tickets: Ticket[] = ticketRecords.map((r, idx) => {
    const f = r.fields;
    const rawType = (f.ticketType ?? 'task') as TicketType;
    const rawPrio = (f.priority ?? 'medium') as TicketPriority;
    const labels = parseCsv(f.labels);
    for (const l of labels) labelSet.add(l);
    const meta = pendingByEntity.get(r.id);
    const isDraft = r.revision === 0 && !f.number;
    const displayKey = f.number || `~${r.id.slice(0, 6)}`;
    const status = colMap[f.status] ? f.status : 'backlog';
    const orderNum = Number(f.order);

    return {
      id: r.id,
      displayKey,
      collabDraft: isDraft,
      collabPending: Boolean(meta?.pending),
      collabConflict: Boolean(meta?.conflict),
      number: parseTicketNumber(f.number, idx),
      title: f.title || 'Sans titre',
      ticketType: VALID_TYPES.has(rawType) ? rawType : 'task',
      status,
      priority: VALID_PRIORITIES.has(rawPrio) ? rawPrio : 'medium',
      order: Number.isFinite(orderNum) ? orderNum : idx * 10,
      labels,
      assignee: f.assignee ? f.assignee : null,
      reporter: f.author || 'équipe',
      epicId: f.epicId ? f.epicId : null,
      sprintId: f.sprint ? f.sprint : null,
      storyPoints: f.storyPoints && Number.isFinite(Number(f.storyPoints)) ? Number(f.storyPoints) : null,
      dueDate: f.dueDate ? f.dueDate : null,
      branch: f.branch ? f.branch : null,
      linkedFiles: parseCsv(f.linkedFiles),
      linkedCommits: parseCsv(f.linkedCommits),
      blockedBy: parseCsv(f.blockedBy),
      agentLock: null,
      description: f.description ?? '',
      acceptanceCriteria: parseCriteria(f.criteria),
      comments: commentsByTicket.get(r.id) ?? [],
      createdAt: f.createdAt || '',
      updatedAt: f.updatedAt || '',
      filePath: `shared://${r.id}`,
    };
  });

  const doneCols = new Set(columns.filter((c) => c.category === 'done').map((c) => c.id));
  const todoCols = new Set(columns.filter((c) => c.category === 'todo').map((c) => c.id));
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const byStatus: Record<string, number> = {};
  let blockedCount = 0;
  let readyCount = 0;

  for (const t of tickets) {
    byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
    const isBlocked = t.blockedBy.some((bid) => {
      const b = byId.get(bid);
      return b && !doneCols.has(b.status);
    });
    if (isBlocked) blockedCount += 1;
    if (todoCols.has(t.status) && !isBlocked) readyCount += 1;
  }

  const projectKey =
    projectName
      .replace(/[^A-Za-z]/g, '')
      .slice(0, 4)
      .toUpperCase() || 'TEAM';

  const config: BoardConfig = {
    version: 1,
    projectKey,
    nextNumber: tickets.length + 1,
    defaultBranchPrefix: 'feat/',
    columns,
    labels: [...labelSet].map((name) => ({ name, color: '#7c3aed' })),
    sprints,
  };

  return {
    config,
    storageMode: 'private',
    boardDir: 'Tableau partagé (Équipe)',
    tickets,
    stats: {
      total: tickets.length,
      byStatus,
      blockedCount,
      lockedCount: 0,
      readyCount,
    },
  };
}

export function buildSharedTicketDetail(
  snapshot: BoardSnapshot,
  ticketId: string
): TicketDetail | null {
  const ticket = snapshot.tickets.find(
    (t) => t.id === ticketId || t.id.toUpperCase() === ticketId.toUpperCase()
  );
  if (!ticket) return null;
  const doneCols = new Set(
    snapshot.config.columns.filter((c) => c.category === 'done').map((c) => c.id)
  );
  const blockers = ticket.blockedBy
    .map((bid) => snapshot.tickets.find((t) => t.id === bid))
    .filter((t): t is Ticket => Boolean(t))
    .map((b) => ({
      id: b.displayKey ?? b.id,
      title: b.title,
      status: b.status,
      done: doneCols.has(b.status),
    }));
  const children = snapshot.tickets.filter((t) => t.epicId === ticket.id);
  return {
    ticket,
    blockers,
    children,
    isBlocked: blockers.some((b) => !b.done),
  };
}

function computeDependencies(replica: Replica, record: SharedRecord): string[] {
  const parents = [
    record.fields.parent,
    record.fields.ticket,
    record.fields.sprint,
    record.fields.status ? 'column:' + record.fields.status : '',
  ].filter(Boolean);
  return replica.pending
    .filter((p) => parents.includes(p.change.edit.id))
    .map((p) => p.change.key);
}

export async function saveSharedRecord(
  scope: Scope,
  replica: Replica,
  record: SharedRecord
): Promise<Replica> {
  const dependencies = computeDependencies(replica, record);
  return local(scope, { type: 'edit', record, dependencies });
}

export function createSharedTicketRecord(input: CreateTicketInput): SharedRecord {
  const fields: Record<string, string> = {
    title: input.title.trim().slice(0, 500),
    status: 'backlog',
    priority: input.priority ?? 'medium',
    ticketType: input.ticketType ?? 'task',
  };
  if (input.description?.trim()) fields.description = input.description.trim();
  if (input.assignee?.trim()) fields.assignee = input.assignee.trim();
  if (input.sprintId?.trim()) fields.sprint = input.sprintId.trim();
  if (input.labels?.length) fields.labels = input.labels.join(',');
  if (input.blockedBy?.length) fields.blockedBy = input.blockedBy.join(',');
  if (input.acceptanceCriteria?.length) {
    fields.criteria = JSON.stringify(input.acceptanceCriteria);
  }
  if (input.storyPoints != null) fields.storyPoints = String(input.storyPoints);
  if (input.dueDate) fields.dueDate = input.dueDate;
  if (input.branch) fields.branch = input.branch;
  if (input.epicId) fields.epicId = input.epicId;

  return {
    id: crypto.randomUUID(),
    kind: 'ticket',
    revision: 0,
    deleted: false,
    fields,
  };
}

export function applyPatchToSharedTicket(
  existing: SharedRecord,
  patch: UpdateTicketInput
): SharedRecord {
  const fields: Record<string, string> = { ...existing.fields };
  if (patch.title !== undefined && patch.title.trim()) {
    fields.title = patch.title.trim().slice(0, 500);
  }
  if (patch.ticketType !== undefined) fields.ticketType = patch.ticketType;
  if (patch.priority !== undefined) fields.priority = patch.priority;
  if (patch.status !== undefined) fields.status = patch.status;
  if (patch.order !== undefined) fields.order = String(patch.order);
  if (patch.description !== undefined) fields.description = patch.description;
  if (patch.assignee !== undefined) {
    if (patch.assignee) fields.assignee = patch.assignee;
    else delete fields.assignee;
  }
  if (patch.sprintId !== undefined) {
    if (patch.sprintId) fields.sprint = patch.sprintId;
    else delete fields.sprint;
  }
  if (patch.epicId !== undefined) {
    if (patch.epicId) fields.epicId = patch.epicId;
    else delete fields.epicId;
  }
  if (patch.storyPoints !== undefined) {
    if (patch.storyPoints != null) fields.storyPoints = String(patch.storyPoints);
    else delete fields.storyPoints;
  }
  if (patch.dueDate !== undefined) {
    if (patch.dueDate) fields.dueDate = patch.dueDate;
    else delete fields.dueDate;
  }
  if (patch.branch !== undefined) {
    if (patch.branch) fields.branch = patch.branch;
    else delete fields.branch;
  }
  if (patch.labels !== undefined) {
    if (patch.labels.length) fields.labels = patch.labels.join(',');
    else delete fields.labels;
  }
  if (patch.blockedBy !== undefined) {
    if (patch.blockedBy.length) fields.blockedBy = patch.blockedBy.join(',');
    else delete fields.blockedBy;
  }
  if (patch.acceptanceCriteria !== undefined) {
    fields.criteria = JSON.stringify(patch.acceptanceCriteria);
  } else if (patch.toggleCriterionIndex !== undefined) {
    const current = parseCriteria(fields.criteria);
    if (current[patch.toggleCriterionIndex]) {
      current[patch.toggleCriterionIndex] = {
        ...current[patch.toggleCriterionIndex],
        done: !current[patch.toggleCriterionIndex].done,
      };
      fields.criteria = JSON.stringify(current);
    }
  }
  return {
    ...existing,
    fields,
  };
}
