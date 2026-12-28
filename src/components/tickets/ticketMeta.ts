import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Bug,
  CheckSquare,
  Equal,
  Flame,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { BoardConfig, Ticket, TicketPriority, TicketType } from '@/types';

export const TICKET_TYPES: TicketType[] = ['epic', 'story', 'task', 'bug', 'chore'];
export const TICKET_PRIORITIES: TicketPriority[] = ['urgent', 'high', 'medium', 'low'];
export const STORY_POINT_OPTIONS = [1, 2, 3, 5, 8, 13];

export const TICKET_TYPE_META: Record<
  TicketType,
  { label: string; labelEn: string; color: string; Icon: LucideIcon }
> = {
  epic: { label: 'Epic', labelEn: 'Epic', color: '#8b5cf6', Icon: Zap },
  story: { label: 'Story', labelEn: 'Story', color: '#10b981', Icon: BookOpen },
  task: { label: 'Tâche', labelEn: 'Task', color: '#3b82f6', Icon: CheckSquare },
  bug: { label: 'Bug', labelEn: 'Bug', color: '#ef4444', Icon: Bug },
  chore: { label: 'Chore', labelEn: 'Chore', color: '#64748b', Icon: Wrench },
};

export const TICKET_PRIORITY_META: Record<
  TicketPriority,
  { label: string; labelEn: string; color: string; Icon: LucideIcon }
> = {
  urgent: { label: 'Urgente', labelEn: 'Urgent', color: '#ef4444', Icon: Flame },
  high: { label: 'Haute', labelEn: 'High', color: '#f97316', Icon: ArrowUp },
  medium: { label: 'Moyenne', labelEn: 'Medium', color: '#eab308', Icon: Equal },
  low: { label: 'Basse', labelEn: 'Low', color: '#64748b', Icon: ArrowDown },
};

export const DEFAULT_LABEL_COLORS = [
  '#3b82f6',
  '#8b5cf6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#ec4899',
  '#06b6d4',
  '#64748b',
];

export function isTicketBlocked(
  ticket: Ticket,
  ticketMap: Map<string, Ticket>,
  config: BoardConfig
): boolean {
  if (ticket.blockedBy.length === 0) return false;
  const doneCols = new Set(
    config.columns.filter((c) => c.category === 'done').map((c) => c.id)
  );
  return ticket.blockedBy.some((bid) => {
    const found = ticketMap.get(bid.toUpperCase());
    return found ? !doneCols.has(found.status) : false;
  });
}

export function getLabelColor(labelName: string, config: BoardConfig): string {
  const found = config.labels.find(
    (l) => l.name.toLowerCase() === labelName.toLowerCase()
  );
  if (found) return found.color;
  let hash = 0;
  for (let i = 0; i < labelName.length; i++) {
    hash = (hash * 31 + labelName.charCodeAt(i)) | 0;
  }
  return DEFAULT_LABEL_COLORS[Math.abs(hash) % DEFAULT_LABEL_COLORS.length];
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
}

export function getBlockedIcon(): LucideIcon {
  return AlertCircle;
}
