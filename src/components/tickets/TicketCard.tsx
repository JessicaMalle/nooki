import { Bot, CheckCircle2, GitBranch, Lock, Sparkles } from 'lucide-react';
import { useDraggable, useDropTarget } from '@/context/DragDropContext';
import type { BoardConfig, Ticket } from '@/types';
import {
  getLabelColor,
  isTicketBlocked,
  TICKET_PRIORITY_META,
  TICKET_TYPE_META,
} from './ticketMeta';

interface TicketCardProps {
  spaceId: string;
  ticket: Ticket;
  config: BoardConfig;
  ticketMap: Map<string, Ticket>;
  selected?: boolean;
  onSelect: (ticketId: string) => void;
  onCopyPrompt: (ticket: Ticket) => void;
  onContextMenuTicket?: (e: React.MouseEvent, ticket: Ticket) => void;
  onDropOnCard: (draggedTicketId: string, targetTicketId: string, position: 'before' | 'after') => void;
}

export function TicketCard({
  spaceId,
  ticket,
  config,
  ticketMap,
  selected,
  onSelect,
  onCopyPrompt,
  onContextMenuTicket,
  onDropOnCard,
}: TicketCardProps) {
  const typeMeta = TICKET_TYPE_META[ticket.ticketType];
  const prioMeta = TICKET_PRIORITY_META[ticket.priority];
  const TypeIcon = typeMeta.Icon;
  const PrioIcon = prioMeta.Icon;

  const blocked = isTicketBlocked(ticket, ticketMap, config);
  const doneCrit = ticket.acceptanceCriteria.filter((c) => c.done).length;
  const totalCrit = ticket.acceptanceCriteria.length;
  const epic = ticket.epicId ? ticketMap.get(ticket.epicId.toUpperCase()) : undefined;

  const { isDragging, dragHandlers } = useDraggable({
    kind: 'ticket',
    spaceId,
    ticketId: ticket.id,
    title: ticket.title,
    ticketType: ticket.ticketType,
    priority: ticket.priority,
    status: ticket.status,
  });

  const { ref, isOver, dropPosition } = useDropTarget({
    id: `ticket-card:${spaceId}:${ticket.id}`,
    mode: 'sortable-y',
    priority: 2,
    accepts: (p) => p.kind === 'ticket' && p.spaceId === spaceId && p.ticketId !== ticket.id,
    getLabel: (p) =>
      p.kind === 'ticket' ? `Déplacer ${p.ticketId}` : null,
    onDrop: (p, pos) => {
      if (p.kind !== 'ticket') return;
      onDropOnCard(p.ticketId, ticket.id, pos === 'after' ? 'after' : 'before');
    },
  });

  return (
    <div ref={ref} className="relative">
      {isOver && dropPosition === 'before' && (
        <div
          aria-hidden="true"
          className="absolute -top-1.5 left-1 right-1 h-0.5 rounded-full z-10"
          style={{ backgroundColor: 'var(--accent)' }}
        />
      )}

      <article
        role="button"
        tabIndex={0}
        onClick={() => onSelect(ticket.id)}
        onContextMenu={(e) => onContextMenuTicket?.(e, ticket)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(ticket.id);
          }
        }}
        {...dragHandlers}
        className={`group rounded-xl border p-3 transition-all cursor-pointer select-none flex flex-col gap-2 ${
          isDragging ? 'opacity-40 scale-[0.98]' : 'hover:border-[var(--border-strong)] hover:shadow-sm'
        } ${selected ? 'ring-2 ring-[var(--accent)] border-transparent' : ''}`}
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: selected
            ? 'transparent'
            : ticket.agentLock
              ? 'var(--status-warning)'
              : 'var(--border-subtle)',
        }}
      >
        {/* Top row: key, type, priority, quick copy prompt */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span title={typeMeta.label} style={{ color: typeMeta.color }} className="shrink-0">
              <TypeIcon className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <span className="font-mono text-[10.5px] font-semibold text-[var(--text-muted)] tracking-tight shrink-0">
              {ticket.displayKey ?? ticket.id}
            </span>
            {ticket.collabConflict ? (
              <span
                className="px-1.5 py-0 rounded-full text-[9.5px] font-semibold shrink-0"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--status-danger) 16%, transparent)',
                  color: 'var(--status-danger)',
                }}
                title="Conflit d'édition à arbitrer dans Équipe"
              >
                Conflit
              </span>
            ) : ticket.collabPending ? (
              <span
                className="px-1.5 py-0 rounded-full text-[9.5px] font-medium shrink-0"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
                title={
                  ticket.collabDraft
                    ? 'Brouillon créé hors ligne, en attente de numérotation serveur'
                    : 'Modification locale en attente de synchronisation'
                }
              >
                {ticket.collabDraft ? 'Brouillon' : 'En attente'}
              </span>
            ) : null}
            <span title={`Priorité : ${prioMeta.label}`} style={{ color: prioMeta.color }} className="shrink-0">
              <PrioIcon className="w-3 h-3" aria-hidden="true" />
            </span>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCopyPrompt(ticket);
            }}
            title="Copier le prompt agent MCP pour ce ticket"
            aria-label={`Copier le prompt agent pour ${ticket.id}`}
            className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-md text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-opacity cursor-pointer shrink-0"
          >
            <Sparkles className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>

        {/* Title */}
        <h3 className="text-[12.5px] font-medium leading-snug text-[var(--text-primary)] line-clamp-2">
          {ticket.title}
        </h3>

        {/* Epic & labels */}
        {(epic || ticket.labels.length > 0 || blocked) && (
          <div className="flex flex-wrap items-center gap-1">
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
            {epic && (
              <span
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium max-w-[140px] truncate"
                style={{
                  backgroundColor: 'color-mix(in srgb, #8b5cf6 14%, transparent)',
                  color: '#8b5cf6',
                }}
                title={`Epic : ${epic.id} ${epic.title}`}
              >
                {epic.title}
              </span>
            )}
            {ticket.labels.slice(0, 3).map((lbl) => {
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
            {ticket.labels.length > 3 && (
              <span className="text-[10px] text-[var(--text-muted)]">+{ticket.labels.length - 3}</span>
            )}
          </div>
        )}

        {/* Footer metadata */}
        <div className="flex items-center justify-between gap-2 pt-0.5 text-[10.5px] text-[var(--text-muted)]">
          <div className="flex items-center gap-2 min-w-0">
            {totalCrit > 0 && (
              <span
                className={`inline-flex items-center gap-1 font-mono ${
                  doneCrit === totalCrit ? 'text-[var(--status-success)]' : ''
                }`}
                title="Critères d'acceptation validés"
              >
                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                {doneCrit}/{totalCrit}
              </span>
            )}
            {ticket.storyPoints != null && (
              <span
                className="px-1.5 py-0 rounded-full font-mono text-[10px] font-semibold"
                style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
                title="Story points"
              >
                {ticket.storyPoints}
              </span>
            )}
            {ticket.branch && (
              <span
                className="inline-flex items-center gap-0.5 font-mono text-[10px] truncate max-w-[90px]"
                title={`Branche Git : ${ticket.branch}`}
              >
                <GitBranch className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
              </span>
            )}
          </div>

          {ticket.agentLock ? (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold shrink-0"
              style={{
                backgroundColor: 'color-mix(in srgb, var(--status-warning) 18%, transparent)',
                color: 'var(--status-warning)',
              }}
              title={`Pris en charge par ${ticket.agentLock.agent}`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-warning)] animate-pulse" />
              <Bot className="w-2.5 h-2.5" aria-hidden="true" />
              <span className="max-w-[78px] truncate">{ticket.agentLock.agent}</span>
            </span>
          ) : ticket.assignee ? (
            <span
              className="px-1.5 py-0.5 rounded-full text-[10px] truncate max-w-[96px]"
              style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
              title={`Assigné à ${ticket.assignee}`}
            >
              {ticket.assignee.replace(/^agent:/, '')}
            </span>
          ) : null}
        </div>
      </article>

      {isOver && dropPosition === 'after' && (
        <div
          aria-hidden="true"
          className="absolute -bottom-1.5 left-1 right-1 h-0.5 rounded-full z-10"
          style={{ backgroundColor: 'var(--accent)' }}
        />
      )}
    </div>
  );
}
