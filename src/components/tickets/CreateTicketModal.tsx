import { useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type {
  BoardConfig,
  CreateTicketInput,
  Locale,
  Ticket,
  TicketPriority,
  TicketType,
} from '@/types';
import {
  STORY_POINT_OPTIONS,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_META,
  TICKET_TYPE_META,
  TICKET_TYPES,
} from './ticketMeta';

interface CreateTicketModalProps {
  open: boolean;
  config: BoardConfig;
  allTickets: Ticket[];
  locale: Locale;
  defaultStatus?: string;
  onClose: () => void;
  onCreate: (input: CreateTicketInput) => Promise<void>;
}

export function CreateTicketModal({
  open,
  config,
  allTickets,
  locale,
  defaultStatus,
  onClose,
  onCreate,
}: CreateTicketModalProps) {
  const [title, setTitle] = useState('');
  const [ticketType, setTicketType] = useState<TicketType>('task');
  const [priority, setPriority] = useState<TicketPriority>('medium');
  const [status, setStatus] = useState<string>(defaultStatus ?? 'todo');
  const [description, setDescription] = useState('');
  const [criteriaText, setCriteriaText] = useState('');
  const [labels, setLabels] = useState<string[]>([]);
  const [sprintId, setSprintId] = useState('');
  const [epicId, setEpicId] = useState('');
  const [storyPoints, setStoryPoints] = useState<number | undefined>(undefined);
  const [dueDate, setDueDate] = useState('');
  const [linkedFilesText, setLinkedFilesText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const epics = useMemo(
    () => allTickets.filter((t) => t.ticketType === 'epic'),
    [allTickets]
  );

  if (!open) return null;

  const toggleLabel = (name: string) => {
    setLabels((prev) =>
      prev.includes(name) ? prev.filter((l) => l !== name) : [...prev, name]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      const acceptanceCriteria = criteriaText
        .split('\n')
        .map((line) => line.replace(/^[-*]\s*(\[[ xX]\]\s*)?/, '').trim())
        .filter(Boolean)
        .map((text) => ({ text, done: false }));
      const linkedFiles = linkedFilesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      await onCreate({
        title: trimmed,
        ticketType,
        priority,
        status: config.columns.some((c) => c.id === status) ? status : config.columns[0]?.id,
        description: description.trim() || undefined,
        acceptanceCriteria: acceptanceCriteria.length > 0 ? acceptanceCriteria : undefined,
        labels: labels.length > 0 ? labels : undefined,
        sprintId: sprintId || undefined,
        epicId: epicId || undefined,
        storyPoints,
        dueDate: dueDate || undefined,
        linkedFiles: linkedFiles.length > 0 ? linkedFiles : undefined,
      });

      setTitle('');
      setDescription('');
      setCriteriaText('');
      setLabels([]);
      setStoryPoints(undefined);
      setDueDate('');
      setLinkedFilesText('');
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        role="dialog"
        aria-modal="true"
        aria-label="Créer un nouveau ticket"
        className="w-full max-w-xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <header
          className="px-5 py-3.5 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Plus className="w-4 h-4 text-[var(--accent)]" />
            Nouveau ticket ({config.projectKey})
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto scroller p-5 flex flex-col gap-4 text-xs">
          <label className="flex flex-col gap-1">
            <span className="font-semibold text-[var(--text-secondary)]">Titre *</span>
            <input
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="ex: Ajouter le filtrage par sprint sur le Kanban"
              className="px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)] outline-none"
              style={{ borderColor: 'var(--border-strong)' }}
            />
          </label>

          <div className="grid grid-cols-3 gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text-secondary)]">Type</span>
              <select
                value={ticketType}
                onChange={(e) => setTicketType(e.target.value as TicketType)}
                className="px-2.5 py-2 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {TICKET_TYPES.map((tt) => (
                  <option key={tt} value={tt}>
                    {locale === 'fr' ? TICKET_TYPE_META[tt].label : TICKET_TYPE_META[tt].labelEn}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text-secondary)]">Priorité</span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TicketPriority)}
                className="px-2.5 py-2 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {TICKET_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {locale === 'fr' ? TICKET_PRIORITY_META[p].label : TICKET_PRIORITY_META[p].labelEn}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text-secondary)]">Colonne</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="px-2.5 py-2 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {config.columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="font-semibold text-[var(--text-secondary)]">Description (Markdown)</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Contexte, objectif, détails techniques…"
              className="px-3 py-2 rounded-xl border bg-[var(--bg-canvas)] outline-none resize-y"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-semibold text-[var(--text-secondary)]">
              Critères d&apos;acceptation (1 par ligne)
            </span>
            <textarea
              value={criteriaText}
              onChange={(e) => setCriteriaText(e.target.value)}
              rows={3}
              placeholder={'Les cartes sont déplaçables entre colonnes\nLes tests unitaires passent'}
              className="px-3 py-2 rounded-xl border bg-[var(--bg-canvas)] outline-none resize-y"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </label>

          <div className="flex flex-col gap-1.5">
            <span className="font-semibold text-[var(--text-secondary)]">Labels</span>
            <div className="flex flex-wrap gap-1.5">
              {config.labels.map((lbl) => {
                const active = labels.includes(lbl.name);
                return (
                  <button
                    key={lbl.name}
                    type="button"
                    onClick={() => toggleLabel(lbl.name)}
                    className="px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer"
                    style={{
                      backgroundColor: active
                        ? `color-mix(in srgb, ${lbl.color} 22%, transparent)`
                        : 'var(--bg-canvas)',
                      color: active ? lbl.color : 'var(--text-secondary)',
                      borderColor: active ? lbl.color : 'var(--border-subtle)',
                    }}
                  >
                    {lbl.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text-secondary)]">Sprint</span>
              <select
                value={sprintId}
                onChange={(e) => setSprintId(e.target.value)}
                className="px-2.5 py-2 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <option value="">Backlog</option>
                {config.sprints.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text-secondary)]">Epic parent</span>
              <select
                value={epicId}
                onChange={(e) => setEpicId(e.target.value)}
                className="px-2.5 py-2 rounded-xl border bg-[var(--bg-canvas)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <option value="">Aucun</option>
                {epics.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.id} — {ep.title}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text-secondary)]">Story Points</span>
              <div className="flex flex-wrap gap-1">
                {STORY_POINT_OPTIONS.map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    onClick={() => setStoryPoints((prev) => (prev === pts ? undefined : pts))}
                    className={`w-8 h-8 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer ${
                      storyPoints === pts
                        ? 'bg-[var(--accent)] text-white border-transparent'
                        : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)]'
                    }`}
                    style={{ borderColor: storyPoints === pts ? 'transparent' : 'var(--border-subtle)' }}
                  >
                    {pts}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text-secondary)]">Échéance</span>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="px-2.5 py-2 rounded-xl border bg-[var(--bg-canvas)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="font-semibold text-[var(--text-secondary)]">
              Fichiers liés (séparés par virgule)
            </span>
            <input
              type="text"
              value={linkedFilesText}
              onChange={(e) => setLinkedFilesText(e.target.value)}
              placeholder="src/App.tsx, crates/nooki-tickets/src/store.rs"
              className="px-3 py-2 rounded-xl border font-mono bg-[var(--bg-canvas)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </label>
        </div>

        <footer
          className="px-5 py-3 border-t flex items-center justify-end gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={!title.trim() || submitting}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            {submitting ? 'Création…' : 'Créer le ticket'}
          </button>
        </footer>
      </form>
    </div>
  );
}
