import { useEffect, useState } from 'react';
import { ArrowRight, FolderOpen, GitBranch, Server, FolderPlus, PanelsTopLeft } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/tauri';
import { action, inputStyle, primary } from '@/components/forge/ConnectAccount';

export type ProjectAction = 'empty' | 'local' | 'init' | 'github' | 'gitnook';
const choices = [
  ['empty', 'Créer un projet sans Git', 'Commencer hors ligne et associer des dossiers plus tard.', PanelsTopLeft],
  ['local', 'Ouvrir un projet local', 'Choisir un dossier ou importer plusieurs projets.', FolderOpen],
  ['github', 'Connecter GitHub', 'Rechercher et cloner mes dépôts.', GitBranch],
  [
    'gitnook',
    'Connecter GitNook',
    'Serveur auto-hébergé uniquement. Nooki ne fournit pas de serveur.',
    Server,
  ],
  ['init', 'Créer un dépôt Git', 'Initialiser un dépôt sur cet appareil.', FolderPlus],
] as const;

export function CommitIdentity({ onSaved }: { onSaved?: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api
      .currentIdentity()
      .then(([n, e]) => {
        setName((old) => old || n);
        setEmail((old) => old || e);
      })
      .catch((e) => setMessage(String(e)));
  }, []);
  return (
    <section className="flex flex-col gap-2 text-xs">
      <p className="text-[var(--text-secondary)]">
        Ce nom et cette adresse seront visibles dans tes commits. Les identités Git déjà configurées restent
        prioritaires.
      </p>
      <div className="flex gap-2">
        <input
          className={inputStyle}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Nom de l’auteur"
          placeholder="Nom de l’auteur"
        />
        <input
          className={inputStyle}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-label="Adresse e-mail des commits"
          placeholder="Adresse e-mail"
          type="email"
        />
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={busy || !name.trim() || !email.trim()}
          className={action}
          onClick={async () => {
            setBusy(true);
            try {
              await api.saveIdentity(name, email);
              setMessage('Identité enregistrée dans Nooki.');
              onSaved?.();
            } catch (e) {
              setMessage(String(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Enregistrer dans Nooki
        </button>
        <span role="status">{message}</span>
      </div>
    </section>
  );
}

export function FirstProject({
  choose,
  skip,
}: {
  choose: (action: ProjectAction) => void;
  skip: () => void;
}) {
  const [identityOpen, setIdentityOpen] = useState(false);
  return (
    <Modal title="Ton premier projet" open onClose={skip} maxWidth="max-w-xl">
      <div className="flex flex-col p-5 gap-4 overflow-auto max-h-[75vh]">
        <p className="text-sm text-[var(--text-secondary)]">
          Git est inclus dans Nooki. Tu peux aussi travailler sans compte.
        </p>
        <details
          onToggle={(event) => setIdentityOpen(event.currentTarget.open)}
          className="rounded-xl bg-[var(--bg-elevated)] p-3 text-xs"
        >
          <summary className="cursor-pointer font-medium">Configurer mon identité Git · Facultatif</summary>
          <div className="mt-3">
            {identityOpen && <CommitIdentity />}
          </div>
        </details>
        <div className="grid grid-cols-2 gap-3">
          {choices.map(([id, label, description, Icon]) => (
            <button
              key={id}
              className="flex flex-col gap-2 rounded-2xl p-4 text-left border border-[var(--border-subtle)] cursor-pointer hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
              onClick={() => choose(id)}
            >
              <Icon size={20} className="text-[var(--accent)]" />
              <span className="text-sm font-semibold">{label}</span>
              <span className="text-xs text-[var(--text-secondary)]">{description}</span>
            </button>
          ))}
        </div>
        <div className="flex justify-between gap-3 items-center">
          <p className="text-xs text-[var(--text-muted)]">Retrouve ces options dans « Ajouter un projet ».</p>
          <button className={primary} onClick={skip}>
            Passer cette étape <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </Modal>
  );
}
