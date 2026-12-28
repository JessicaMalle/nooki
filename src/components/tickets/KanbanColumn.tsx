import { useState } from 'react';
import { Plus } from 'lucide-react';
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
  onQuickCreate: (columnId: string, title: string) => Promise<void>;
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
  onQuickCreate,
  onDropToColumn,
  onDropOnCard,
}: KanbanColumnProps) {
  const [adding, setAdding] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [saving, setSaving] = useState(false);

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

  const submitQuickAdd = async () => {
    const trimmed = draftTitle.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await onQuickCreate(column.id, trimmed);
      setDraftTitle('');
      setAdding(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      ref={ref}
      aria-label={column.name}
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
            onDropOnCard={(draggedId, targetId, pos) =>
              onDropOnCard(draggedId, targetId, column.id, pos)
            }
          />
        ))}
      </div>

      {/* Inline quick-add */}
      <div className="px-2.5 pb-2.5 shrink-0">
        {adding ? (
          <div
            className="rounded-xl border p-2 flex flex-col gap-2"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <input
              type="text"
              autoFocus
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void submitQuickAdd();
                } else if (e.key === 'Escape') {
                  setAdding(false);
                  setDraftTitle('');
                }
              }}
              placeholder="Titre du ticket…"
              className="w-full text-xs bg-transparent outline-none text-[var(--text-primary)]"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAdding(false);
                  setDraftTitle('');
                }}
                className="px-2 py-1 rounded-lg text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={!draftTitle.trim() || saving}
                onClick={() => void submitQuickAdd()}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-white disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                Ajouter
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Ajouter un ticket</span>
          </button>
        )}
      </div>
    </section>
  );
}
