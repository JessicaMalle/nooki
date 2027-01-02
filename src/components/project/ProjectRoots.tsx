import { useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { Collaboration } from '@/components/collaboration/Collaboration';
import { api, pickDirectory } from '@/lib/tauri';
import type { SpaceEntry } from '@/types';

interface Props {
  project: SpaceEntry;
  roots: SpaceEntry[];
  managed: boolean;
  selected: string;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onOpenCollaboration?: (split?: boolean) => void;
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
  onOpenCollaboration,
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
    <div className="flex items-center gap-3 px-4 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)]">
      <label className="flex items-center gap-2 min-w-0">
        <span className="shrink-0">Dossier actif</span>
        <select
          aria-label="Dossier actif"
          value={selected}
          disabled={busy}
          className="rounded-md border bg-[var(--bg-elevated)] py-1 px-2 min-w-0 max-w-80"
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
        <>
          <button
            className="inline-flex items-center gap-1 text-[var(--accent)] shrink-0"
            disabled={busy}
            onClick={() => void change(null)}
          >
            <FolderPlus size={14} /> Associer un dossier ou dépôt
          </button>
          {current &&
            (confirm === current.id ? (
              <>
                <span>Conserver les fichiers et retirer le lien ?</span>
                <button disabled={busy} onClick={() => void change(current.id, true)}>
                  Confirmer
                </button>
                <button onClick={() => setConfirm(null)}>Annuler</button>
              </>
            ) : (
              <>
                <button disabled={busy} onClick={() => void change(current.id)}>
                  Rattacher
                </button>
                <button disabled={busy} onClick={() => setConfirm(current.id)}>
                  Détacher
                </button>
              </>
            ))}
        </>
      )}
      <span className="ml-auto truncate text-[var(--text-muted)]">
        Tickets et tâches communs au projet
      </span>
      {!readOnly && (
        <Collaboration projectId={project.id} onOpenWorkspace={onOpenCollaboration} />
      )}
    </div>
  );
}
