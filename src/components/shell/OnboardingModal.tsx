import { useState } from 'react';
import { BookOpen, Check, Code2, Compass, Moon, Sparkles } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { NookiIcon } from '@/context/AppIconContext';
import type { MigrationSummary, ModulesConfig } from '@/types';

interface OnboardingModalProps {
  open: boolean;
  migration: MigrationSummary | null;
  onSelectProfile: (profile: string, customModules?: ModulesConfig) => Promise<void>;
}

const PROFILES = [
  {
    id: 'product_builder',
    title: 'Product & Tech Studio (Passerelle Hybride)',
    desc: 'Docs, Tickets Kanban, Checklists, Terminal assisté, Git guidé (avec aperçu) et Notes — sans la complexité serveur SSH/Forge.',
    Icon: Compass,
  },
  {
    id: 'full',
    title: 'Suite Complète Nooki',
    desc: 'Git + Docs + Terminal intégré + Serveurs SSH/SFTP + Synchronisation IA + Grimoires + Sas Zen + Tâches + Forge.',
    Icon: Sparkles,
  },
  {
    id: 'dev_duo',
    title: 'Dev Studio (Compact 100 % Tech)',
    desc: 'Client Git visuel compact, AI Commits, documentation, terminal intégré, explorateur SSH/SFTP et Forge.',
    Icon: Code2,
  },
  {
    id: 'sanctuary',
    title: 'Sanctuaire & Grimoires',
    desc: 'Notes Markdown local-first, Sas de décharge mentale Zen et gestionnaire de tâches.',
    Icon: Moon,
  },
];

export function OnboardingModal({ open, migration, onSelectProfile }: OnboardingModalProps) {
  const [selected, setSelected] = useState('full');
  const [busy, setBusy] = useState(false);

  return (
    <Modal open={open} onClose={() => {}} title="Bienvenue dans Nooki ✨" maxWidth="max-w-xl">
      <div className="p-6 flex flex-col gap-5 text-sm">
        <div className="flex items-center gap-4">
          <NookiIcon
            alt="Nooki"
            className="w-16 h-16 rounded-2xl object-cover shadow-md ring-1 ring-white/15"
          />
          <div>
            <h2 className="text-lg font-bold tracking-tight">Toute ta suite Nook, au même endroit</h2>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              Choisis ton profil de départ — tu pourras activer ou masquer chaque module à tout
              moment dans <strong>Paramètres → Modules</strong>.
            </p>
          </div>
        </div>

        {migration && (
          <div
            className="rounded-xl border px-3.5 py-2.5 text-xs flex items-center gap-2"
            style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--border-strong)' }}
          >
            <BookOpen className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <span>
              Migration automatique réussie : <strong>{migration.imported_projects}</strong>{' '}
              projet(s), <strong>{migration.imported_grimoires}</strong> grimoire(s)
              {migration.imported_sanctuary ? ' + ton Sas de décharge existant' : ''} importés sans
              modifier tes anciennes configs.
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-2.5">
          {PROFILES.map(({ id, title, desc, Icon }) => {
            const active = selected === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSelected(id)}
                className={`flex items-start gap-3 p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                  active ? 'ring-2 ring-[var(--accent)]' : 'hover:border-[var(--border-strong)]'
                }`}
                style={{
                  backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              >
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--accent)' }}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-semibold text-sm flex items-center justify-between">
                    <span>{title}</span>
                    {active && <Check className="w-4 h-4 text-[var(--accent)]" />}
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">{desc}</p>
                </div>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onSelectProfile(selected);
            } finally {
              setBusy(false);
            }
          }}
          className="self-end px-5 py-2.5 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
          style={{ background: 'var(--brand-gradient)' }}
        >
          Commencer avec Nooki
        </button>
      </div>
    </Modal>
  );
}
