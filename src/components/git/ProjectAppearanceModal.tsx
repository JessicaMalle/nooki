import { useMemo, useState } from 'react';
import { ImagePlus, RotateCcw, Search } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { PROJECT_COLORS, PROJECT_LUCIDE_ICONS } from '@/lib/projectIcons';
import { api, pickImageFile } from '@/lib/tauri';
import type { SpaceEntry } from '@/types';

interface ProjectAppearanceModalProps {
  open: boolean;
  space: SpaceEntry | null;
  onClose: () => void;
  onUpdated: () => void;
}

export function ProjectAppearanceModal({
  open,
  space,
  onClose,
  onUpdated,
}: ProjectAppearanceModalProps) {
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  const filteredIcons = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? PROJECT_LUCIDE_ICONS.filter(
          (i) => i.id.includes(q) || i.label.toLowerCase().includes(q)
        )
      : PROJECT_LUCIDE_ICONS;
    return list.slice(0, 72);
  }, [query]);

  if (!space) return null;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      onUpdated();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Apparence — ${space.name}`} maxWidth="max-w-lg">
      <div className="p-5 flex flex-col gap-5 text-sm">
        {/* Colors */}
        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Couleur de la tuile
          </div>
          <div className="flex flex-wrap gap-2">
            {PROJECT_COLORS.map((c) => (
              <button
                key={c.hex}
                type="button"
                disabled={busy}
                title={c.label}
                onClick={() => void run(() => api.setSpaceColor(space.id, c.hex))}
                className={`w-7 h-7 rounded-lg transition-transform hover:scale-110 cursor-pointer ${
                  space.color === c.hex ? 'ring-2 ring-offset-2 ring-[var(--text-primary)]' : ''
                }`}
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>
        </div>

        {/* Custom image upload */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              const file = await pickImageFile('Choisir une icône de projet');
              if (file) {
                await run(() => api.setSpaceIconFile(space.id, file));
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border hover:bg-[var(--bg-elevated)] cursor-pointer"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <ImagePlus className="w-3.5 h-3.5 text-[var(--accent)]" />
            Importer une image (PNG/SVG)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await api.clearSpaceIconFile(space.id);
                await api.setSpaceLucideIcon(space.id, null);
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Réinitialiser (initiales)
          </button>
        </div>

        {/* Lucide icon picker */}
        <div className="flex flex-col gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher parmi 1 500+ icônes Lucide (ex: gamepad, rocket, cat)…"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border text-xs bg-[var(--bg-elevated)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>

          <div className="grid grid-cols-8 gap-1.5 max-h-56 overflow-y-auto scroller p-1">
            {filteredIcons.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                disabled={busy}
                title={label}
                onClick={() => void run(() => api.setSpaceLucideIcon(space.id, id))}
                className={`h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  space.lucide_icon === id
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
