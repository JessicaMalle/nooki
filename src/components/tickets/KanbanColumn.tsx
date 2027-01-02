import { useDropTarget } from '@/context/DragDropContext';
import type { BoardColumn, BoardConfig, Ticket } from '@/types';
import { TicketCard } from './TicketCard';

interface KanbanColumnProps {
  spaceId: string;
  column: BoardColumn;
  tickets: Ticket[];
  config: BoardConfig;
  ticketMap: Map<string, Ticket>;
  selectedTicketId: string | null;
  onSelectTicket: (ticketId: string) => void;
  onCopyPrompt: (ticket: Ticket) => void;
  onContextMenuTicket?: (e: React.MouseEvent, ticket: Ticket) => void;
  onContextMenuColumn?: (e: React.MouseEvent, column: BoardColumn) => void;
  onDropToColumn: (draggedTicketId: string, targetColumnId: string) => void;
  onDropOnCard: (
    draggedTicketId: string,
    targetTicketId: string,
    targetColumnId: string,
    position: 'before' | 'after'
  ) => void;
}

export function KanbanColumn({
  spaceId,
  column,
  tickets,
  config,
  ticketMap,
  selectedTicketId,
  onSelectTicket,
  onCopyPrompt,
  onContextMenuTicket,
  onContextMenuColumn,
  onDropToColumn,
  onDropOnCard,
}: KanbanColumnProps) {
  const overWip = column.wipLimit != null && tickets.length > column.wipLimit;

  const { ref, isOver } = useDropTarget({
    id: `ticket-col:${spaceId}:${column.id}`,
    mode: 'container',
    priority: 1,
    accepts: (p) => p.kind === 'ticket' && p.spaceId === spaceId,
    getLabel: (p) => (p.kind === 'ticket' ? `Déplacer ${p.ticketId} → ${column.name}` : null),
    onDrop: (p) => {
      if (p.kind !== 'ticket') return;
      onDropToColumn(p.ticketId, column.id);
    },
  });

  return (
    <section
      ref={ref}
      aria-label={column.name}
      onContextMenu={(e) => onContextMenuColumn?.(e, column)}
      className={`w-[292px] shrink-0 h-full flex flex-col rounded-2xl border transition-colors ${
        isOver ? 'ring-2 ring-[var(--accent)] border-transparent' : ''
      }`}
      style={{
        backgroundColor: isOver ? 'var(--accent-soft)' : 'var(--bg-elevated)',
        borderColor: isOver
          ? 'transparent'
          : overWip
            ? 'var(--status-warning)'
            : 'var(--border-subtle)',
      }}
    >
      {/* Column Header */}
      <header className="px-3.5 py-2.5 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: column.color }}
            aria-hidden="true"
          />
          <h2 className="text-xs font-semibold tracking-tight text-[var(--text-primary)] truncate">
            {column.name}
          </h2>
        </div>

        <span
          className={`px-2 py-0.5 rounded-full text-[10.5px] font-mono font-semibold shrink-0 ${
            overWip ? 'text-[var(--status-warning)]' : 'text-[var(--text-muted)]'
          }`}
          style={{
            backgroundColor: overWip
              ? 'color-mix(in srgb, var(--status-warning) 18%, transparent)'
              : 'var(--bg-surface)',
          }}
          title={
            column.wipLimit != null
              ? `${tickets.length} / limite WIP ${column.wipLimit}`
              : `${tickets.length} ticket(s)`
          }
        >
          {column.wipLimit != null ? `${tickets.length}/${column.wipLimit}` : tickets.length}
        </span>
      </header>

      {/* Cards Scroll Area */}
      <div
        data-dnd-scroll="y"
        className="flex-1 overflow-y-auto scroller px-2.5 pb-2.5 flex flex-col gap-2 min-h-[60px]"
      >
        {tickets.map((ticket) => (
          <TicketCard
            key={ticket.id}
            spaceId={spaceId}
            ticket={ticket}
            config={config}
            ticketMap={ticketMap}
            selected={selectedTicketId === ticket.id}
            onSelect={onSelectTicket}
            onCopyPrompt={onCopyPrompt}
            onContextMenuTicket={onContextMenuTicket}
            onDropOnCard={(draggedId, targetId, pos) =>
              onDropOnCard(draggedId, targetId, column.id, pos)
            }
          />
        ))}
      </div>
    </section>
  );
}
