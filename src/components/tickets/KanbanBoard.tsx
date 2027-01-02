import { useMemo } from 'react';
import type { BoardColumn, BoardConfig, Ticket } from '@/types';
import { KanbanColumn } from './KanbanColumn';

interface KanbanBoardProps {
  spaceId: string;
  config: BoardConfig;
  tickets: Ticket[];
  allTicketsMap: Map<string, Ticket>;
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

export function KanbanBoard({
  spaceId,
  config,
  tickets,
  allTicketsMap,
  selectedTicketId,
  onSelectTicket,
  onCopyPrompt,
  onContextMenuTicket,
  onContextMenuColumn,
  onDropToColumn,
  onDropOnCard,
}: KanbanBoardProps) {
  const orderedColumns = useMemo(
    () => [...config.columns].sort((a, b) => a.order - b.order),
    [config.columns]
  );

  const grouped = useMemo(() => {
    const map = new Map<string, Ticket[]>();
    for (const col of orderedColumns) {
      map.set(col.id, []);
    }
    for (const t of tickets) {
      const bucket = map.get(t.status);
      if (bucket) {
        bucket.push(t);
      } else if (orderedColumns[0]) {
        map.get(orderedColumns[0].id)?.push(t);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.order - b.order || a.number - b.number);
    }
    return map;
  }, [orderedColumns, tickets]);

  return (
    <div
      data-dnd-scroll="both"
      className="flex-1 overflow-x-auto overflow-y-hidden scroller px-5 py-4"
    >
      <div className="h-full inline-flex items-start gap-3.5 min-w-full">
        {orderedColumns.map((col) => (
          <KanbanColumn
            key={col.id}
            spaceId={spaceId}
            column={col}
            tickets={grouped.get(col.id) ?? []}
            config={config}
            ticketMap={allTicketsMap}
            selectedTicketId={selectedTicketId}
            onSelectTicket={onSelectTicket}
            onCopyPrompt={onCopyPrompt}
            onContextMenuTicket={onContextMenuTicket}
            onContextMenuColumn={onContextMenuColumn}
            onDropToColumn={onDropToColumn}
            onDropOnCard={onDropOnCard}
          />
        ))}
      </div>
    </div>
  );
}
