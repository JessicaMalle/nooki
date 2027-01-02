import { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, Check, CheckSquare, Copy, FileText, Hash, Kanban, Plus, Search, Trash2 } from 'lucide-react';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { useContextMenu } from '@/context/ContextMenuContext';
import { useModules } from '@/context/ModulesContext';
import { writeClipboardText } from '@/lib/clipboard';
import { api } from '@/lib/tauri';
import type { GlobalTodoItem, SpaceEntry, TodoItem } from '@/types';

interface TasksWorkspaceProps {
  /** If provided, scopes tasks to this single Space; otherwise shows Global Cross-Space Tasks. */
  space?: SpaceEntry | null;
  allSpaces: SpaceEntry[];
  bridgeMode?: boolean;
  refreshSignal: number;
  onJumpToFile?: (spaceId: string, relPath: string) => void;
  onToast: (msg: string) => void;
}

export function TasksWorkspace({
  space,
  allSpaces,
  bridgeMode = true,
  refreshSignal,
  onJumpToFile,
  onToast,
}: TasksWorkspaceProps) {
  const modules = useModules();
  const { openContextMenu } = useContextMenu();
  const isGlobal = !space;
  const [globalTasks, setGlobalTasks] = useState<GlobalTodoItem[]>([]);
  const [spaceTasks, setSpaceTasks] = useState<TodoItem[]>([]);
  const [filter, setFilter] = useState<'open' | 'done' | 'all'>('open');
  const [selectedSpaceFilter, setSelectedSpaceFilter] = useState<string>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [newText, setNewText] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [targetSpaceId, setTargetSpaceId] = useState<string>(
    space?.id ?? allSpaces.find((s) => s.kind !== 'sanctuary')?.id ?? ''
  );
  const [submitting, setSubmitting] = useState(false);

  const taskableSpaces = useMemo(
    () => allSpaces.filter((s) => s.kind !== 'sanctuary'),
    [allSpaces]
  );

  useEffect(() => {
    if (space) {
      setTargetSpaceId(space.id);
    } else if (!targetSpaceId && taskableSpaces.length > 0) {
      setTargetSpaceId(taskableSpaces[0].id);
    }
  }, [space, taskableSpaces, targetSpaceId]);

  const loadTasks = useCallback(async () => {
    try {
      if (space) {
        const list = await api.listSpaceTasks(space.id);
        setSpaceTasks(list);
      } else {
        const list = await api.listAllTasks();
        setGlobalTasks(list);
      }
    } catch (e) {
      onToast(String(e));
    }
  }, [space, onToast]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks, refreshSignal]);

  const normalizedTasks: GlobalTodoItem[] = useMemo(() => {
    if (isGlobal) return globalTasks;
    return spaceTasks.map((t) => ({
      ...t,
      spaceId: space!.id,
      spaceName: space!.name,
      spaceKind: space!.kind,
      spaceEmoji: space!.emoji || (space!.kind === 'project' ? '📚' : '📓'),
    }));
  }, [isGlobal, globalTasks, spaceTasks, space]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const item of normalizedTasks) {
      for (const tg of item.tags) set.add(tg);
    }
    return Array.from(set).sort();
  }, [normalizedTasks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return normalizedTasks.filter((t) => {
      if (filter === 'open' && t.completed) return false;
      if (filter === 'done' && !t.completed) return false;
      if (isGlobal && selectedSpaceFilter !== 'all' && t.spaceId !== selectedSpaceFilter) {
        return false;
      }
      if (selectedTag && !t.tags.includes(selectedTag)) return false;
      if (q) {
        const hay = `${t.text} ${t.noteTitle} ${t.path} ${t.spaceName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [normalizedTasks, filter, isGlobal, selectedSpaceFilter, selectedTag, search]);

  const openCount = normalizedTasks.filter((t) => !t.completed).length;
  const doneCount = normalizedTasks.filter((t) => t.completed).length;

  const handleAdd = async () => {
    const trimmed = newText.trim();
    const sid = space?.id ?? targetSpaceId;
    if (!trimmed || !sid || submitting) return;
    setSubmitting(true);
    try {
      await api.addSpaceTask({
        spaceId: sid,
        text: trimmed,
        dueDate: dueDate || undefined,
      });
      setNewText('');
      setDueDate('');
      await loadTasks();
    } catch (e) {
      onToast(String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggle = async (t: GlobalTodoItem) => {
    try {
      await api.toggleSpaceTask(t.spaceId, t.path, t.lineNumber);
      await loadTasks();
    } catch (e) {
      onToast(String(e));
    }
  };

  const handleDelete = async (t: GlobalTodoItem) => {
    try {
      await api.deleteSpaceTask(t.spaceId, t.path, t.lineNumber);
      await loadTasks();
    } catch (e) {
      onToast(String(e));
    }
  };

  const handlePromoteToTicket = async (t: GlobalTodoItem) => {
    try {
      const ticket = await api.ticketsPromoteMarkdownTask({
        spaceId: t.spaceId,
        relPath: t.path,
        lineNumber: t.lineNumber,
        title: t.text.replace(/\s+#\S+/g, '').replace(/\s+@\d{4}-\d{2}-\d{2}/g, '').trim() || t.text,
        tags: t.tags,
        dueDate: t.dueDate,
      });
      onToast(`Ticket ${ticket.id} créé depuis la tâche Kanban ✨`);
    } catch (e) {
      onToast(String(e));
    }
  };

  return (
    <div className="flex-1 h-full flex flex-col overflow-hidden bg-[var(--bg-canvas)]">
      {isGlobal && (
        <header
          className="h-[52px] px-5 border-b flex items-center justify-between gap-3 shrink-0 select-none"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <CheckSquare className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
            <span className="font-semibold text-[13.5px] tracking-tight">Toutes mes tâches</span>
          </div>
          <span className="text-xs font-mono text-[var(--text-muted)]">
            {openCount} ouvertes · {doneCount} faites
          </span>
        </header>
      )}
      <div className="flex-1 overflow-y-auto scroller px-8 py-7">
      <div className="max-w-3xl mx-auto flex flex-col gap-5">
        {!isGlobal && (
          <div className="flex items-center justify-between gap-4">
            <div>
              <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
                <CheckSquare className="w-4 h-4 text-[var(--accent)]" />
                {bridgeMode ? `Checklists Markdown — ${space!.name}` : `Tâches — ${space!.name}`}
              </h1>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                {bridgeMode ? (
                  <>
                    Synchronisées avec les cases <code>- [ ]</code> de tes docs Markdown. Pour un
                    suivi complet ou l&apos;aide d&apos;un agent IA, transforme une ligne en{' '}
                    <strong>Ticket Kanban</strong>.
                  </>
                ) : (
                  <>
                    Synchronisées directement avec les cases <code>- [ ]</code> de tes fichiers
                    Markdown.
                  </>
                )}
              </p>
            </div>
            <div className="text-xs font-mono text-[var(--text-muted)]">
              {openCount} ouvertes · {doneCount} faites
            </div>
          </div>
        )}

        {/* Quick add composer */}
        <div
          className="rounded-2xl border p-4 flex flex-col gap-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex gap-2">
            <input
              type="text"
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAdd();
                }
              }}
              placeholder="Ajouter une tâche (#tag, @2026-12-30)…"
              className="flex-1 px-3.5 py-2 rounded-xl border text-sm bg-[var(--bg-elevated)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="button"
              disabled={!newText.trim() || !targetSpaceId || submitting}
              onClick={() => void handleAdd()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              <Plus className="w-3.5 h-3.5" />
              Ajouter
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            {isGlobal && taskableSpaces.length > 0 && (
              <select
                aria-label="Espace cible"
                value={targetSpaceId}
                onChange={(e) => setTargetSpaceId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border bg-[var(--bg-elevated)] text-xs"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {taskableSpaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.emoji || (s.kind === 'project' ? '📚' : '📓')} {s.name}
                  </option>
                ))}
              </select>
            )}
            <label
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Calendar className="w-3.5 h-3.5 text-[var(--accent)]" />
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="bg-transparent outline-none text-xs"
              />
            </label>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex p-0.5 rounded-xl border text-xs"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            {(['open', 'done', 'all'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-3 py-1 rounded-lg font-medium cursor-pointer ${
                  filter === f
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {f === 'open' ? `À faire (${openCount})` : f === 'done' ? `Faites (${doneCount})` : 'Toutes'}
              </button>
            ))}
          </div>

          {isGlobal && (
            <select
              aria-label="Filtrer par espace"
              value={selectedSpaceFilter}
              onChange={(e) => setSelectedSpaceFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border text-xs bg-[var(--bg-surface)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <option value="all">Tous les espaces</option>
              {taskableSpaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}

          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrer les tâches…"
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border text-xs bg-[var(--bg-surface)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
        </div>

        {allTags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {allTags.map((tg) => (
              <button
                key={tg}
                type="button"
                onClick={() => setSelectedTag((prev) => (prev === tg ? null : tg))}
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] border cursor-pointer ${
                  selectedTag === tg
                    ? 'bg-[var(--accent)] text-white border-transparent'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
                style={{ borderColor: selectedTag === tg ? 'transparent' : 'var(--border-subtle)' }}
              >
                <Hash className="w-3 h-3" />
                {tg}
              </button>
            ))}
          </div>
        )}

        {/* Task List */}
        <div className="flex flex-col gap-2">
          {filtered.length === 0 ? (
            <div
              className="rounded-2xl border border-dashed p-10 text-center text-xs text-[var(--text-muted)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Aucune tâche correspondante ✨
            </div>
          ) : (
            filtered.map((t) => (
              <div
                key={`${t.spaceId}:${t.id}`}
                onContextMenu={(e) => {
                  const items: ContextMenuItem[] = [
                    { type: 'label', label: t.text },
                    {
                      type: 'item',
                      id: 'toggle-task',
                      label: t.completed ? 'Rouvrir la tâche' : 'Marquer comme terminée',
                      icon: <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
                      onSelect: () => void handleToggle(t),
                    },
                    ...(onJumpToFile
                      ? [
                          {
                            type: 'item' as const,
                            id: 'jump-file',
                            label: `Ouvrir ${t.path}:${t.lineNumber}`,
                            icon: <FileText className="w-3.5 h-3.5" aria-hidden="true" />,
                            onSelect: () => onJumpToFile(t.spaceId, t.path),
                          },
                        ]
                      : []),
                    ...(t.spaceKind === 'project' && modules.tickets
                      ? [
                          {
                            type: 'item' as const,
                            id: 'promote-ticket',
                            label: 'Promouvoir en Ticket Kanban',
                            icon: <Kanban className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
                            onSelect: () => void handlePromoteToTicket(t),
                          },
                        ]
                      : []),
                    { type: 'separator' },
                    {
                      type: 'item',
                      id: 'copy-task',
                      label: 'Copier le texte',
                      icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
                      onSelect: () => {
                        void writeClipboardText(t.text)
                          .then(() => onToast('Texte copié'))
                          .catch(() => {});
                      },
                    },
                    { type: 'separator' },
                    {
                      type: 'item',
                      id: 'delete-task',
                      label: 'Supprimer la tâche',
                      icon: <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />,
                      tone: 'danger',
                      onSelect: () => void handleDelete(t),
                    },
                  ];
                  openContextMenu(e, items, { ariaLabel: 'Actions de la tâche' });
                }}
                className="group flex items-start gap-3 px-4 py-3 rounded-xl border transition-colors hover:border-[var(--border-strong)]"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <input
                  type="checkbox"
                  checked={t.completed}
                  onChange={() => void handleToggle(t)}
                  className="mt-1 w-4 h-4 cursor-pointer"
                />
                <div className="flex-1 min-w-0">
                  <div
                    className={`text-sm leading-snug ${
                      t.completed ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {t.text}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-[var(--text-muted)]">
                    {isGlobal && (
                      <span
                        className="px-1.5 py-0.5 rounded-md font-medium"
                        style={{ backgroundColor: 'var(--bg-elevated)' }}
                      >
                        {t.spaceEmoji} {t.spaceName}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onJumpToFile?.(t.spaceId, t.path)}
                      className="inline-flex items-center gap-1 hover:text-[var(--accent)] cursor-pointer"
                    >
                      <FileText className="w-3 h-3" />
                      {t.path}:{t.lineNumber}
                    </button>
                    {t.dueDate && (
                      <span className="inline-flex items-center gap-1 text-[var(--accent)] font-mono">
                        <Calendar className="w-3 h-3" />
                        {t.dueDate}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  {t.spaceKind === 'project' && modules.tickets && (
                    <button
                      type="button"
                      onClick={() => void handlePromoteToTicket(t)}
                      title="Promouvoir cette case en Ticket Kanban structuré"
                      aria-label="Promouvoir en ticket Kanban"
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium hover:bg-[var(--bg-elevated)] text-[var(--accent)] transition-opacity cursor-pointer ${
                        bridgeMode ? 'opacity-90 hover:opacity-100' : 'opacity-0 group-hover:opacity-100'
                      }`}
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <Kanban className="w-3 h-3" />
                      {bridgeMode && <span>→ Ticket</span>}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(t)}
                    title="Supprimer cette tâche"
                    className="opacity-0 group-hover:opacity-100 p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-danger)] transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
