import { useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { api, pickDirectory } from '@/lib/tauri';
import type { SpaceEntry } from '@/types';

interface Props {
  project: SpaceEntry;
  roots: SpaceEntry[];
  managed: boolean;
  selected: string;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onChanged: () => void;
  onToast: (message: string) => void;
}

export function ProjectRoots({
  project,
  roots,
  managed,
  selected,
  readOnly,
  onSelect,
  onChanged,
  onToast,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const current = roots.find((root) => root.id === selected);
  const change = async (id: string | null, remove = false) => {
    setBusy(true);
    try {
      const path = remove ? null : await pickDirectory('Choisir la racine du dossier ou du dépôt');
      if (!remove && !path) return;
      const next = await api.changeProjectRoot(project.id, id, path);
      onChanged();
      onSelect(next);
      setConfirm(null);
    } catch (error) {
      onToast(String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="nooki-subbar flex items-center gap-2.5 px-3.5 h-9 border-b text-xs text-[var(--text-secondary)] min-w-0 overflow-hidden shrink-0 select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <label className="flex items-center gap-2 min-w-0">
        <span className="nooki-subbar-label shrink-0 text-[var(--text-muted)]">Dossier actif</span>
        <select
          aria-label="Dossier actif"
          value={selected}
          disabled={busy}
          className="rounded-lg border bg-[var(--bg-elevated)] py-1 px-2 text-xs text-[var(--text-primary)] min-w-0 max-w-[min(19rem,42cqi)] truncate outline-none cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
          onChange={(event) => {
            setConfirm(null);
            onSelect(event.target.value);
          }}
        >
          <option value={project.id}>
            {managed ? 'Documents du projet' : project.name + ' · principal'}
          </option>
          {roots.map((root) => (
            <option key={root.id} value={root.id}>
              {root.name} · {root.path}
            </option>
          ))}
          {!current && selected !== project.id && (
            <option value={selected}>Dossier indisponible</option>
          )}
        </select>
      </label>
      {!readOnly && (
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors shrink-0 whitespace-nowrap cursor-pointer disabled:opacity-50"
            disabled={busy}
            onClick={() => void change(null)}
          >
            <FolderPlus size={14} aria-hidden="true" />
            <span>Associer un dossier ou dépôt</span>
          </button>
          {current &&
            (confirm === current.id ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-[var(--text-muted)] whitespace-nowrap">
                  Conserver les fichiers et retirer le lien ?
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void change(current.id, true)}
                  className="px-2 py-0.5 rounded-md font-medium text-[var(--status-danger)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Confirmer
                </button>
                <button
                  type="button"
                  onClick={() => setConfirm(null)}
                  className="px-2 py-0.5 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Annuler
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void change(current.id)}
                  className="px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Rattacher
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirm(current.id)}
                  className="px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] hover:text-[var(--status-danger)] transition-colors cursor-pointer whitespace-nowrap"
                >
                  Détacher
                </button>
              </>
            ))}
        </div>
      )}
      <span className="nooki-subbar-hint ml-auto truncate text-[11px] text-[var(--text-muted)]">
        Tickets et tâches communs au projet
      </span>
    </div>
  );
}
