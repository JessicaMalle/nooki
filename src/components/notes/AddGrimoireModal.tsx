import { useEffect, useState } from 'react';
import { BookPlus, FolderOpen, GitBranch, Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api, pickDirectory } from '@/lib/tauri';

interface AddGrimoireModalProps {
  open: boolean;
  onClose: () => void;
  onAdded: (grimoireId: string) => void;
}

export function AddGrimoireModal({ open, onClose, onAdded }: AddGrimoireModalProps) {
  const [tab, setTab] = useState<'create' | 'open' | 'clone'>('create');
  const [baseDir, setBaseDir] = useState('');
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('📓');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    api
      .getDefaultCloneDir()
      .then(setBaseDir)
      .catch(() => {});
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="Ajouter un Grimoire" maxWidth="max-w-md">
      <div className="p-5 flex flex-col gap-4 text-xs">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--bg-elevated)]">
          {(
            [
              ['create', 'Créer'],
              ['open', 'Ouvrir dossier'],
              ['clone', 'Cloner Git'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setError(null);
              }}
              className={`py-1.5 rounded-lg font-medium cursor-pointer ${
                tab === id
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'open' && (
          <div className="flex flex-col gap-3">
            <p className="text-[var(--text-secondary)]">
              Ouvre un dossier Markdown / Grimoire NoteNook existant sur ton disque.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const dir = await pickDirectory('Ouvrir un Grimoire existant');
                if (!dir) return;
                setBusy(true);
                setError(null);
                try {
                  const card = await api.addExistingGrimoire(dir);
                  onAdded(card.id);
                  onClose();
                } catch (e) {
                  setError(String(e));
                } finally {
                  setBusy(false);
                }
              }}
              className="self-start inline-flex items-center gap-2 px-4 py-2 rounded-xl font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              <FolderOpen className="w-4 h-4" />
              Choisir un dossier
            </button>
          </div>
        )}

        {tab === 'create' && (
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!name.trim() || !baseDir.trim()) return;
              const slug = name
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '');
              const fullPath = `${baseDir.replace(/\/+$/, '')}/${slug || 'grimoire'}`;
              setBusy(true);
              setError(null);
              try {
                const card = await api.createNewGrimoire({
                  path: fullPath,
                  name: name.trim(),
                  emoji: emoji.trim() || '📓',
                  remoteUrl: remoteUrl.trim() || undefined,
                });
                onAdded(card.id);
                onClose();
              } catch (err) {
                setError(String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="grid grid-cols-[1fr_72px] gap-2">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nom du Grimoire (ex: Game Design Bible)"
                className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <input
                type="text"
                value={emoji}
                onChange={(e) => setEmoji(e.target.value)}
                className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] text-center"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={baseDir}
                onChange={(e) => setBaseDir(e.target.value)}
                placeholder="Dossier parent"
                className="flex-1 px-3 py-2 rounded-xl border bg-[var(--bg-elevated)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <button
                type="button"
                onClick={async () => {
                  const dir = await pickDirectory('Dossier parent');
                  if (dir) setBaseDir(dir);
                }}
                className="px-3 py-2 rounded-xl border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Parcourir
              </button>
            </div>
            <input
              type="text"
              value={remoteUrl}
              onChange={(e) => setRemoteUrl(e.target.value)}
              placeholder="URL remote Git optionnelle (GitNook / GitHub)"
              className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] font-mono"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="submit"
              disabled={busy || !name.trim() || !baseDir.trim()}
              className="self-start inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-semibold text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookPlus className="w-3.5 h-3.5" />}
              Créer le Grimoire
            </button>
          </form>
        )}

        {tab === 'clone' && (
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!remoteUrl.trim() || !baseDir.trim()) return;
              const folder =
                name.trim() ||
                remoteUrl
                  .trim()
                  .replace(/\.git$/, '')
                  .split('/')
                  .pop() ||
                'grimoire';
              setBusy(true);
              setError(null);
              try {
                const card = await api.cloneGrimoire(remoteUrl.trim(), baseDir.trim(), folder);
                onAdded(card.id);
                onClose();
              } catch (err) {
                setError(String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <input
              type="text"
              value={remoteUrl}
              onChange={(e) => setRemoteUrl(e.target.value)}
              placeholder="URL Git du Grimoire"
              className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] font-mono"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <input
              type="text"
              value={baseDir}
              onChange={(e) => setBaseDir(e.target.value)}
              placeholder="Dossier parent"
              className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="submit"
              disabled={busy || !remoteUrl.trim() || !baseDir.trim()}
              className="self-start inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-semibold text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitBranch className="w-3.5 h-3.5" />}
              Cloner & ouvrir
            </button>
          </form>
        )}

        {error && (
          <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)]" style={{ color: 'var(--status-danger)' }}>
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
