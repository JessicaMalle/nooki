import { useEffect, useState } from 'react';
import { FolderOpen, FolderPlus, FolderSearch, Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api, pickDirectory } from '@/lib/tauri';
import type { NookiConfig } from '@/types';
import { CommitIdentity, type ProjectAction } from './FirstProject';
import { RepositoryPicker, sessionKey } from '../forge/RepositoryPicker';
import { primary, action } from '../forge/ConnectAccount';

type AddTab = 'empty' | 'local' | 'init' | 'clone';

interface AddProjectModalProps {
  config: NookiConfig;
  initial: ProjectAction;
  open: boolean;
  onClose: () => void;
  onOpenScanModal: () => void;
  onAdded: (spaceId: string) => void;
}

export function AddProjectModal({
  config,
  initial,
  open,
  onClose,
  onOpenScanModal,
  onAdded,
}: AddProjectModalProps) {
  const [tab, setTab] = useState<AddTab>(initial === 'github' || initial === 'gitnook' ? 'clone' : initial);
  const [provider, setProvider] = useState<'github' | 'gitnook' | 'url'>(
    initial === 'gitnook' ? 'gitnook' : 'github'
  );
  const [parentDir, setParentDir] = useState('');
  const [folderName, setFolderName] = useState('');
  const [projectName, setProjectName] = useState('');
  const [branch, setBranch] = useState('main');
  const [createReadme, setCreateReadme] = useState(true);
  const [initialCommit, setInitialCommit] = useState(true);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || (tab !== 'clone' && tab !== 'init')) return;
    setError(null);
    api
      .getDefaultCloneDir()
      .then((d) => setParentDir((current) => current || d))
      .catch(() => {});
  }, [open, tab]);

  return (
    <Modal open={open} onClose={onClose} title="Ajouter un projet" maxWidth="max-w-xl">
      <div className="p-5 flex flex-col gap-4 text-sm max-h-[76vh] overflow-y-auto">
        <div className="flex gap-1.5 p-1 rounded-xl bg-[var(--bg-elevated)]">
          {(
            [
              ['local', 'Dossier local'],
              ['empty', 'Sans Git'],
              ['init', 'Nouveau dépôt'],
              ['clone', 'Cloner (GitNook / GitHub / URL)'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setError(null);
              }}
              className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                tab === id
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'empty' && (
          <form className="flex flex-col gap-3" onSubmit={async (event) => {
            event.preventDefault();
            if (busy || !projectName.trim()) return;
            setBusy(true);
            setError(null);
            try {
              onAdded(await api.createEmptyProject(projectName.trim()));
              onClose();
            } catch (e) {
              setError(String(e));
            } finally {
              setBusy(false);
            }
          }}>
            <label htmlFor="project-name">Nom du projet</label>
            <input id="project-name" required value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="px-3 py-2 rounded-lg border bg-[var(--bg-elevated)]" />
            <p className="text-xs text-[var(--text-secondary)]">
              Nooki conserve tes documents et tickets sur cet appareil. Tu pourras associer des dossiers ou des dépôts plus tard.
            </p>
            <button type="submit" className={primary} disabled={busy || !projectName.trim()}>Créer le projet</button>
          </form>
        )}
        {tab === 'local' && (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-[var(--text-secondary)]">
              Ouvre un dossier avec ou sans Git (dépôt existant, prototype ou documentation) ou
              scanne tout un dossier parent (ex. <code>~/Projects/apps</code>) en un clic.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const dir = await pickDirectory('Nooki — Sélectionner un projet');
                  if (!dir) return;
                  setBusy(true);
                  setError(null);
                  try {
                    const summary = await api.addLocalRepo(dir);
                    onAdded(summary.id);
                    onClose();
                  } catch (e) {
                    setError(String(e));
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                <FolderOpen className="w-4 h-4" />
                Choisir un dossier local
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenScanModal();
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                <FolderSearch className="w-4 h-4 text-[var(--accent)]" />
                Scanner un dossier parent
              </button>
            </div>
          </div>
        )}

        {tab === 'init' && (
          <form
            className="flex flex-col gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                const summary = await api.initGitProject({
                  parentDir,
                  folderName: folderName.trim() || null,
                  defaultBranch: branch.trim() || 'main',
                  createReadme,
                  initialCommit,
                });
                onAdded(summary.id);
                onClose();
              } catch (err) {
                setError(String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="flex gap-2">
              <input
                type="text"
                value={parentDir}
                onChange={(e) => setParentDir(e.target.value)}
                placeholder="Dossier parent (ex: ~/Projects/apps)"
                className="flex-1 px-3 py-2 rounded-lg border text-xs bg-[var(--bg-elevated)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <button
                type="button"
                onClick={async () => {
                  const dir = await pickDirectory('Dossier parent');
                  if (dir) setParentDir(dir);
                }}
                className="px-3 py-2 rounded-lg border text-xs hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Parcourir
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder="Nom du nouveau dossier"
                className="px-3 py-2 rounded-lg border text-xs bg-[var(--bg-elevated)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="Branche (main)"
                className="px-3 py-2 rounded-lg border text-xs bg-[var(--bg-elevated)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>
            <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createReadme}
                  onChange={(e) => setCreateReadme(e.target.checked)}
                />
                Créer README.md
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={initialCommit}
                  onChange={(e) => setInitialCommit(e.target.checked)}
                />
                Commit initial
              </label>
            </div>
            {initialCommit && (
              <details open={Boolean(error?.includes('identité'))}>
                <summary className="text-xs cursor-pointer mb-2">Identité Git du premier commit</summary>
                <CommitIdentity onSaved={() => setError(null)} />
              </details>
            )}
            <button
              type="submit"
              disabled={busy || !parentDir.trim()}
              className="self-start inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderPlus className="w-3.5 h-3.5" />
              )}
              Initialiser & ajouter
            </button>
          </form>
        )}

        {tab === 'clone' && (
          <>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['github', 'GitHub'],
                  ['gitnook', 'GitNook · Auto-hébergé'],
                  ['url', 'URL'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={provider === id}
                  className={provider === id ? primary : action}
                  onClick={() => setProvider(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <RepositoryPicker
              key={sessionKey(config, provider)}
              provider={provider}
              config={config}
              onOpen={(id) => {
                onAdded(id);
                onClose();
              }}
            />
          </>
        )}

        {error && (
          <div
            className="text-xs px-3 py-2 rounded-lg"
            style={{ color: 'var(--status-danger)', backgroundColor: 'var(--bg-elevated)' }}
          >
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
