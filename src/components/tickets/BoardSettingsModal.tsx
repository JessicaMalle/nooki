import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, FolderGit2, Lock, Plus, Settings2, Trash2, X } from 'lucide-react';
import type {
  BoardColumn,
  BoardConfig,
  ColumnCategory,
  SprintStatus,
  TicketStorageMode,
} from '@/types';
import { DEFAULT_LABEL_COLORS } from './ticketMeta';

interface BoardSettingsModalProps {
  open: boolean;
  config: BoardConfig;
  storageMode: TicketStorageMode;
  boardDir: string;
  onClose: () => void;
  onSaveConfig: (next: BoardConfig) => Promise<void>;
  onChangeStorageMode: (mode: TicketStorageMode, addToGitignore: boolean) => Promise<void>;
  onAddToGitignore: () => Promise<void>;
}

export function BoardSettingsModal({
  open,
  config,
  storageMode,
  boardDir,
  onClose,
  onSaveConfig,
  onChangeStorageMode,
  onAddToGitignore,
}: BoardSettingsModalProps) {
  const [draft, setDraft] = useState<BoardConfig>(config);
  const [newColName, setNewColName] = useState('');
  const [newLabelName, setNewLabelName] = useState('');
  const [newSprintName, setNewSprintName] = useState('');
  const [saving, setSaving] = useState(false);
  const [migrating, setMigrating] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(config);
    }
  }, [open, config]);

  if (!open) return null;

  const moveCol = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= draft.columns.length) return;
    const cols = [...draft.columns];
    [cols[idx], cols[target]] = [cols[target], cols[idx]];
    setDraft({
      ...draft,
      columns: cols.map((c, i) => ({ ...c, order: i })),
    });
  };

  const updateCol = (idx: number, patch: Partial<BoardColumn>) => {
    const cols = draft.columns.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    setDraft({ ...draft, columns: cols });
  };

  const addColumn = () => {
    const name = newColName.trim();
    if (!name) return;
    const id = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const safeId = id || `col_${draft.columns.length + 1}`;
    setDraft({
      ...draft,
      columns: [
        ...draft.columns,
        {
          id: draft.columns.some((c) => c.id === safeId) ? `${safeId}_${Date.now() % 1000}` : safeId,
          name,
          category: 'in_progress',
          color: DEFAULT_LABEL_COLORS[draft.columns.length % DEFAULT_LABEL_COLORS.length],
          wipLimit: null,
          order: draft.columns.length,
        },
      ],
    });
    setNewColName('');
  };

  const addLabel = () => {
    const name = newLabelName.trim().toLowerCase();
    if (!name || draft.labels.some((l) => l.name === name)) return;
    setDraft({
      ...draft,
      labels: [
        ...draft.labels,
        {
          name,
          color: DEFAULT_LABEL_COLORS[draft.labels.length % DEFAULT_LABEL_COLORS.length],
        },
      ],
    });
    setNewLabelName('');
  };

  const addSprint = () => {
    const name = newSprintName.trim();
    if (!name) return;
    setDraft({
      ...draft,
      sprints: [
        ...draft.sprints,
        {
          id: `sprint-${Date.now().toString(36)}`,
          name,
          goal: '',
          status: 'planned',
          startDate: null,
          endDate: null,
        },
      ],
    });
    setNewSprintName('');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveConfig(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleMigrate = async (target: TicketStorageMode) => {
    if (target === storageMode || migrating) return;
    setMigrating(true);
    try {
      await onChangeStorageMode(target, false);
    } finally {
      setMigrating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Paramètres du tableau Kanban"
        className="w-full max-w-2xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <header
          className="px-5 py-3.5 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-[var(--accent)]" />
            Paramètres du board Kanban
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

        <div className="flex-1 overflow-y-auto scroller p-5 flex flex-col gap-5 text-xs">
          {/* Storage mode */}
          <section
            className="rounded-xl border p-4 flex flex-col gap-3"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="font-semibold text-xs">Mode de stockage hybride</div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={migrating}
                onClick={() => void handleMigrate('repo')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  storageMode === 'repo' ? 'ring-2 ring-[var(--accent)] border-transparent' : ''
                }`}
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: storageMode === 'repo' ? 'transparent' : 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center gap-1.5 font-semibold mb-1">
                  <FolderGit2 className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Dans le dépôt (.nooki/)
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Markdown + YAML versionnable avec Git et partagé avec toute l&apos;équipe.
                </p>
              </button>

              <button
                type="button"
                disabled={migrating}
                onClick={() => void handleMigrate('private')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  storageMode === 'private' ? 'ring-2 ring-[var(--accent)] border-transparent' : ''
                }`}
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: storageMode === 'private' ? 'transparent' : 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center gap-1.5 font-semibold mb-1">
                  <Lock className="w-3.5 h-3.5 text-[var(--status-warning)]" />
                  Privé hors-Git
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Stocké dans ~/.config/nooki/boards/ — ne touche jamais le dépôt Git.
                </p>
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono text-[var(--text-muted)]">
              <span className="truncate">{boardDir}</span>
              {storageMode === 'repo' && (
                <button
                  type="button"
                  onClick={() => void onAddToGitignore()}
                  className="px-2.5 py-1 rounded-lg border font-sans font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer shrink-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Ajouter .nooki/ au .gitignore
                </button>
              )}
            </div>
          </section>

          {/* Identity */}
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text-secondary)]">Clé projet</span>
              <input
                type="text"
                value={draft.projectKey}
                onChange={(e) =>
                  setDraft({ ...draft, projectKey: e.target.value.toUpperCase().slice(0, 6) })
                }
                className="px-3 py-1.5 rounded-xl border font-mono bg-[var(--bg-canvas)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-semibold text-[var(--text-secondary)]">Préfixe branche Git</span>
              <input
                type="text"
                value={draft.defaultBranchPrefix}
                onChange={(e) => setDraft({ ...draft, defaultBranchPrefix: e.target.value })}
                className="px-3 py-1.5 rounded-xl border font-mono bg-[var(--bg-canvas)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </label>
          </div>

          {/* Columns */}
          <section className="flex flex-col gap-2">
            <h3 className="font-semibold text-[var(--text-secondary)]">Colonnes & Limites WIP</h3>
            <div className="flex flex-col gap-1.5">
              {draft.columns.map((col, idx) => (
                <div
                  key={col.id}
                  className="flex items-center gap-2 p-2 rounded-xl border bg-[var(--bg-canvas)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <input
                    type="color"
                    value={col.color}
                    onChange={(e) => updateCol(idx, { color: e.target.value })}
                    className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                  />
                  <input
                    type="text"
                    value={col.name}
                    onChange={(e) => updateCol(idx, { name: e.target.value })}
                    className="flex-1 min-w-0 px-2 py-1 rounded-lg border bg-[var(--bg-surface)] outline-none"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <select
                    value={col.category}
                    onChange={(e) => updateCol(idx, { category: e.target.value as ColumnCategory })}
                    className="px-2 py-1 rounded-lg border bg-[var(--bg-surface)] cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <option value="todo">À faire</option>
                    <option value="in_progress">En cours</option>
                    <option value="done">Terminé</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    placeholder="WIP"
                    value={col.wipLimit ?? ''}
                    onChange={(e) =>
                      updateCol(idx, {
                        wipLimit: e.target.value ? Math.max(1, Number(e.target.value)) : null,
                      })
                    }
                    className="w-16 px-2 py-1 rounded-lg border font-mono bg-[var(--bg-surface)] outline-none"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button
                    type="button"
                    onClick={() => moveCol(idx, -1)}
                    disabled={idx === 0}
                    className="p-1 rounded hover:bg-[var(--bg-elevated)] disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveCol(idx, 1)}
                    disabled={idx === draft.columns.length - 1}
                    className="p-1 rounded hover:bg-[var(--bg-elevated)] disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  {draft.columns.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          columns: draft.columns
                            .filter((_, i) => i !== idx)
                            .map((c, i) => ({ ...c, order: i })),
                        })
                      }
                      className="p-1 rounded text-[var(--status-danger)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  placeholder="Nouvelle colonne…"
                  className="flex-1 px-3 py-1.5 rounded-xl border bg-[var(--bg-canvas)] outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <button
                  type="button"
                  onClick={addColumn}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border hover:bg-[var(--bg-elevated)] cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Ajouter
                </button>
              </div>
            </div>
          </section>

          {/* Sprints */}
          <section className="flex flex-col gap-2">
            <h3 className="font-semibold text-[var(--text-secondary)]">Sprints</h3>
            {draft.sprints.map((sp, idx) => (
              <div
                key={sp.id}
                className="flex items-center gap-2 p-2 rounded-xl border bg-[var(--bg-canvas)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <input
                  type="text"
                  value={sp.name}
                  onChange={(e) => {
                    const next = [...draft.sprints];
                    next[idx] = { ...sp, name: e.target.value };
                    setDraft({ ...draft, sprints: next });
                  }}
                  className="flex-1 px-2 py-1 rounded-lg border bg-[var(--bg-surface)] outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <select
                  value={sp.status}
                  onChange={(e) => {
                    const next = [...draft.sprints];
                    next[idx] = { ...sp, status: e.target.value as SprintStatus };
                    setDraft({ ...draft, sprints: next });
                  }}
                  className="px-2 py-1 rounded-lg border bg-[var(--bg-surface)] cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <option value="planned">Planifié</option>
                  <option value="active">Actif</option>
                  <option value="completed">Terminé</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      sprints: draft.sprints.filter((_, i) => i !== idx),
                    })
                  }
                  className="p-1 rounded text-[var(--status-danger)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            <div className="flex gap-2">
              <input
                type="text"
                value={newSprintName}
                onChange={(e) => setNewSprintName(e.target.value)}
                placeholder="ex: Sprint 1 — MVP Kanban"
                className="flex-1 px-3 py-1.5 rounded-xl border bg-[var(--bg-canvas)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <button
                type="button"
                onClick={addSprint}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter
              </button>
            </div>
          </section>

          {/* Labels */}
          <section className="flex flex-col gap-2">
            <h3 className="font-semibold text-[var(--text-secondary)]">Labels</h3>
            <div className="flex flex-wrap gap-1.5">
              {draft.labels.map((lbl, idx) => (
                <span
                  key={lbl.name}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${lbl.color} 15%, transparent)`,
                    color: lbl.color,
                    borderColor: `color-mix(in srgb, ${lbl.color} 35%, transparent)`,
                  }}
                >
                  {lbl.name}
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        labels: draft.labels.filter((_, i) => i !== idx),
                      })
                    }
                    className="cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newLabelName}
                onChange={(e) => setNewLabelName(e.target.value)}
                placeholder="Nouveau label…"
                className="flex-1 px-3 py-1.5 rounded-xl border bg-[var(--bg-canvas)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <button
                type="button"
                onClick={addLabel}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter
              </button>
            </div>
          </section>
        </div>

        <footer
          className="px-5 py-3 border-t flex items-center justify-end gap-2 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs bg-[var(--bg-elevated)] cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            {saving ? 'Enregistrement…' : 'Enregistrer'}
          </button>
        </footer>
      </div>
    </div>
  );
}
