import { useMemo } from 'react';
import { Bot, Lock, Sparkles } from 'lucide-react';
import type { BoardConfig, Ticket, TicketPriority } from '@/types';
import {
  getLabelColor,
  isTicketBlocked,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_META,
  TICKET_TYPE_META,
} from './ticketMeta';

interface TicketListViewProps {
  config: BoardConfig;
  tickets: Ticket[];
  allTicketsMap: Map<string, Ticket>;
  selectedTicketId: string | null;
  onSelectTicket: (ticketId: string) => void;
  onChangeStatus: (ticketId: string, status: string) => void;
  onChangePriority: (ticketId: string, priority: TicketPriority) => void;
  onCopyPrompt: (ticket: Ticket) => void;
  onContextMenuTicket?: (e: React.MouseEvent, ticket: Ticket) => void;
}

export function TicketListView({
  config,
  tickets,
  allTicketsMap,
  selectedTicketId,
  onSelectTicket,
  onChangeStatus,
  onChangePriority,
  onCopyPrompt,
  onContextMenuTicket,
}: TicketListViewProps) {
  const groups = useMemo(() => {
    const sprintOrder: Record<string, number> = {
      active: 0,
      planned: 1,
      completed: 3,
    };
    const sortedSprints = [...config.sprints].sort(
      (a, b) => (sprintOrder[a.status] ?? 2) - (sprintOrder[b.status] ?? 2)
    );

    const out: Array<{ key: string; title: string; badge?: string; items: Ticket[] }> = [];
    for (const sp of sortedSprints) {
      const items = tickets.filter((t) => t.sprintId === sp.id);
      if (items.length > 0 || sp.status === 'active') {
        out.push({
          key: sp.id,
          title: sp.name,
          badge: sp.status === 'active' ? 'Actif' : sp.status === 'planned' ? 'Planifié' : 'Terminé',
          items,
        });
      }
    }

    const backlogItems = tickets.filter(
      (t) => !t.sprintId || !config.sprints.some((s) => s.id === t.sprintId)
    );
    out.push({
      key: '__backlog__',
      title: 'Backlog',
      items: backlogItems,
    });
    return out;
  }, [config.sprints, tickets]);

  return (
    <div className="flex-1 overflow-y-auto scroller px-6 py-5">
      <div className="max-w-5xl mx-auto flex flex-col gap-5">
        {groups.map((group) => (
          <section
            key={group.key}
            className="rounded-2xl border overflow-hidden"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <header
              className="px-4 py-2.5 border-b flex items-center justify-between gap-2"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                <h2 className="text-xs font-semibold text-[var(--text-primary)]">{group.title}</h2>
                {group.badge && (
                  <span
                    className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                    style={{
                      backgroundColor:
                        group.badge === 'Actif' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                      color: group.badge === 'Actif' ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    {group.badge}
                  </span>
                )}
              </div>
              <span className="text-[11px] font-mono text-[var(--text-muted)]">
                {group.items.length} ticket{group.items.length > 1 ? 's' : ''}
              </span>
            </header>

            {group.items.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                Aucun ticket dans cette section.
              </div>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                {group.items.map((ticket) => {
                  const typeMeta = TICKET_TYPE_META[ticket.ticketType];
                  const TypeIcon = typeMeta.Icon;
                  const blocked = isTicketBlocked(ticket, allTicketsMap, config);
                  return (
                    <div
                      key={ticket.id}
                      onClick={() => onSelectTicket(ticket.id)}
                      onContextMenu={(e) => onContextMenuTicket?.(e, ticket)}
                      className={`group px-4 py-2.5 flex items-center gap-3 hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer ${
                        selectedTicketId === ticket.id ? 'bg-[var(--accent-soft)]' : ''
                      }`}
                    >
                      <span title={typeMeta.label} style={{ color: typeMeta.color }} className="shrink-0">
                        <TypeIcon className="w-3.5 h-3.5" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-[var(--text-muted)] w-[86px] shrink-0">
                        {ticket.id}
                      </span>
                      <span className="flex-1 min-w-0 text-[12.5px] font-medium truncate text-[var(--text-primary)]">
                        {ticket.title}
                      </span>

                      <div className="hidden md:flex items-center gap-1 shrink-0">
                        {blocked && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold"
                            style={{
                              backgroundColor: 'color-mix(in srgb, var(--status-danger) 14%, transparent)',
                              color: 'var(--status-danger)',
                            }}
                          >
                            <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                            Bloqué
                          </span>
                        )}
                        {ticket.labels.slice(0, 2).map((lbl) => {
                          const color = getLabelColor(lbl, config);
                          return (
                            <span
                              key={lbl}
                              className="px-1.5 py-0.5 rounded-md text-[10px] font-medium"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)`,
                                color,
                              }}
                            >
                              {lbl}
                            </span>
                          );
                        })}
                        {ticket.agentLock && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold"
                            style={{
                              backgroundColor: 'color-mix(in srgb, var(--status-warning) 18%, transparent)',
                              color: 'var(--status-warning)',
                            }}
                          >
                            <Bot className="w-2.5 h-2.5" aria-hidden="true" />
                            {ticket.agentLock.agent}
                          </span>
                        )}
                      </div>

                      <select
                        aria-label={`Priorité de ${ticket.id}`}
                        value={ticket.priority}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => onChangePriority(ticket.id, e.target.value as TicketPriority)}
                        className="px-2 py-1 rounded-lg border text-[11px] bg-[var(--bg-canvas)] shrink-0 cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        {TICKET_PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {TICKET_PRIORITY_META[p].label}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label={`Statut de ${ticket.id}`}
                        value={ticket.status}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => onChangeStatus(ticket.id, e.target.value)}
                        className="px-2 py-1 rounded-lg border text-[11px] bg-[var(--bg-canvas)] shrink-0 cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        {config.columns.map((col) => (
                          <option key={col.id} value={col.id}>
                            {col.name}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCopyPrompt(ticket);
                        }}
                        title="Copier prompt agent"
                        aria-label={`Copier le prompt agent pour ${ticket.id}`}
                        className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer shrink-0"
                      >
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
