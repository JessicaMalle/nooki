import { useEffect, useRef, useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { suggestGroupNameForProjects } from '@/lib/dragDrop';
import { computeProjectInitials } from '@/lib/initials';
import { getContrastForeground, PROJECT_COLORS } from '@/lib/projectIcons';
import type { InitialsMode, SpaceEntry } from '@/types';

interface CreateGroupFromDropModalProps {
  open: boolean;
  projects: SpaceEntry[];
  existingGroupCount: number;
  spaceIcons: Record<string, string>;
  initialsMode: InitialsMode;
  onClose: () => void;
  onConfirm: (name: string, color: string | null, emoji: string | null, projectIds: string[]) => Promise<void>;
}

export function CreateGroupFromDropModal({
  open,
  projects,
  existingGroupCount,
  spaceIcons,
  initialsMode,
  onClose,
  onConfirm,
}: CreateGroupFromDropModalProps) {
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('');
  const [color, setColor] = useState<string>(PROJECT_COLORS[0].hex);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const suggested = suggestGroupNameForProjects(projects);
    setName(suggested);
    setEmoji('');
    setColor(PROJECT_COLORS[existingGroupCount % PROJECT_COLORS.length].hex);
    setSubmitting(false);
    window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
  }, [open, projects, existingGroupCount]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || submitting) return;
    setSubmitting(true);
    try {
      await onConfirm(
        clean,
        color,
        emoji.trim() || null,
        projects.map((p) => p.id)
      );
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        projects.length > 1
          ? `Nouveau groupe pour ${projects.length} projets`
          : 'Nouveau groupe de projets'
      }
      maxWidthClass="w-[460px]"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="p-5 flex flex-col gap-4 text-xs">
        {/* Preview of projects being grouped */}
        {projects.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {projects.map((p) => {
              const bg = p.color || '#7c3aed';
              const fg = getContrastForeground(bg);
              const iconUrl = spaceIcons[p.id];
              return (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-xl border text-[11.5px] font-medium"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <span
                    className="w-5 h-5 rounded-md flex items-center justify-center text-[9px] font-bold overflow-hidden shrink-0"
                    style={{ backgroundColor: iconUrl ? 'var(--bg-surface)' : bg, color: fg }}
                  >
                    {iconUrl ? (
                      <img src={iconUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      computeProjectInitials(p.name, initialsMode)
                    )}
                  </span>
                  <span className="truncate max-w-[160px]">{p.name}</span>
                </span>
              );
            })}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="dnd-new-group-name" className="font-medium text-[var(--text-secondary)]">
            Nom du groupe
          </label>
          <input
            id="dnd-new-group-name"
            ref={inputRef}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex. Godot, Suite Nook, Clients…"
            className="h-9 px-3 rounded-xl border bg-[var(--bg-canvas)] text-sm outline-none"
            style={{ borderColor: 'var(--border-strong)' }}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="dnd-new-group-emoji" className="font-medium text-[var(--text-secondary)]">
            Emoji (optionnel — vide = mosaïque 2×2)
          </label>
          <input
            id="dnd-new-group-emoji"
            type="text"
            value={emoji}
            onChange={(e) => setEmoji(e.target.value)}
            placeholder="🎮, 🚀, 🧪…"
            className="h-9 px-3 rounded-xl border bg-[var(--bg-canvas)] text-xs outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="font-medium text-[var(--text-secondary)]">Couleur</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {PROJECT_COLORS.slice(0, 12).map((c) => (
              <button
                key={c.hex}
                type="button"
                title={c.label}
                aria-label={`Couleur ${c.label}`}
                aria-pressed={color === c.hex}
                onClick={() => setColor(c.hex)}
                className={`w-6 h-6 rounded-full cursor-pointer transition-transform hover:scale-110 ${
                  color === c.hex ? 'ring-2 ring-offset-2 ring-[var(--text-primary)]' : ''
                }`}
                style={{
                  backgroundColor: c.hex,
                  ['--tw-ring-offset-color' as string]: 'var(--bg-surface)',
                }}
              />
            ))}
          </div>
        </div>

        <div
          className="pt-3 border-t flex items-center justify-end gap-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3.5 rounded-xl border text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={!name.trim() || submitting}
            className="h-9 px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
            Créer le groupe
          </button>
        </div>
      </form>
    </Modal>
  );
}
