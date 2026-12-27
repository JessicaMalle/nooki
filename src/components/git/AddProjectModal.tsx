import { useEffect, useState } from 'react';
import { FolderOpen, FolderPlus, FolderSearch, GitBranch, Globe, Loader2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api, pickDirectory } from '@/lib/tauri';
import type { RemoteRepoItem } from '@/types';

type AddTab = 'local' | 'init' | 'clone';

interface AddProjectModalProps {
  open: boolean;
  onClose: () => void;
  onOpenScanModal: () => void;
  onAdded: (spaceId: string) => void;
}

export function AddProjectModal({
  open,
  onClose,
  onOpenScanModal,
  onAdded,
}: AddProjectModalProps) {
  const [tab, setTab] = useState<AddTab>('local');
  const [parentDir, setParentDir] = useState('');
  const [folderName, setFolderName] = useState('');
  const [branch, setBranch] = useState('main');
  const [createReadme, setCreateReadme] = useState(true);
  const [initialCommit, setInitialCommit] = useState(true);

  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneFolder, setCloneFolder] = useState('');
  const [remoteRepos, setRemoteRepos] = useState<RemoteRepoItem[]>([]);
  const [loadingRemotes, setLoadingRemotes] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    api
      .getDefaultCloneDir()
      .then((d) => setParentDir(d))
      .catch(() => {});
  }, [open]);

  const loadGitNookRepos = async () => {
    setLoadingRemotes(true);
    setError(null);
    try {
      const list = await api.listGitNookRepos();
      setRemoteRepos(list);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingRemotes(false);
    }
  };

  const loadGitHubRepos = async () => {
    setLoadingRemotes(true);
    setError(null);
    try {
      const list = await api.listGitHubRepos();
      setRemoteRepos(list);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoadingRemotes(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Ajouter un projet Git" maxWidth="max-w-xl">
      <div className="p-5 flex flex-col gap-4 text-sm">
        <div className="flex gap-1.5 p-1 rounded-xl bg-[var(--bg-elevated)]">
          {(
            [
              ['local', 'Dossier local'],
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

        {tab === 'local' && (
          <div className="flex flex-col gap-3">
            <p className="text-xs text-[var(--text-secondary)]">
              Ouvre un dépôt Git existant sur ton Mac ou scanne tout un dossier parent (ex.{' '}
              <code>~/Projects/apps</code>) en un clic.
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
            <button
              type="submit"
              disabled={busy || !parentDir.trim()}
              className="self-start inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderPlus className="w-3.5 h-3.5" />}
              Initialiser & ajouter
            </button>
          </form>
        )}

        {tab === 'clone' && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={loadingRemotes}
                onClick={() => void loadGitNookRepos()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                <Globe className="w-3.5 h-3.5 text-[var(--accent)]" />
                Mes dépôts GitNook
              </button>
              <button
                type="button"
                disabled={loadingRemotes}
                onClick={() => void loadGitHubRepos()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                <GitBranch className="w-3.5 h-3.5 text-[var(--accent)]" />
                Mes dépôts GitHub
              </button>
            </div>

            {remoteRepos.length > 0 && (
              <div
                className="max-h-36 overflow-y-auto scroller rounded-xl border p-1.5 flex flex-col gap-1"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {remoteRepos.map((r) => (
                  <button
                    key={`${r.provider}:${r.full_name}`}
                    type="button"
                    onClick={() => {
                      setCloneUrl(r.http_url);
                      setCloneFolder(r.name);
                    }}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left text-xs hover:bg-[var(--bg-elevated)] cursor-pointer"
                  >
                    <span className="font-medium truncate">{r.full_name}</span>
                    <span className="text-[10px] text-[var(--text-muted)]">{r.provider}</span>
                  </button>
                ))}
              </div>
            )}

            <form
              className="flex flex-col gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!cloneUrl.trim() || !parentDir.trim()) return;
                const folder =
                  cloneFolder.trim() ||
                  cloneUrl
                    .trim()
                    .replace(/\.git$/, '')
                    .split('/')
                    .pop() ||
                  'repo';
                setBusy(true);
                setError(null);
                try {
                  const summary = await api.cloneRemoteProject(
                    cloneUrl.trim(),
                    parentDir.trim(),
                    folder
                  );
                  onAdded(summary.id);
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
                value={cloneUrl}
                onChange={(e) => setCloneUrl(e.target.value)}
                placeholder="URL Git (https://... ou ssh://...)"
                className="px-3 py-2 rounded-lg border text-xs bg-[var(--bg-elevated)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={parentDir}
                  onChange={(e) => setParentDir(e.target.value)}
                  placeholder="Dossier parent"
                  className="px-3 py-2 rounded-lg border text-xs bg-[var(--bg-elevated)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <input
                  type="text"
                  value={cloneFolder}
                  onChange={(e) => setCloneFolder(e.target.value)}
                  placeholder="Nom du dossier local"
                  className="px-3 py-2 rounded-lg border text-xs bg-[var(--bg-elevated)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </div>
              <button
                type="submit"
                disabled={busy || !cloneUrl.trim() || !parentDir.trim()}
                className="self-start inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Cloner & ouvrir
              </button>
            </form>
          </div>
        )}

        {error && (
          <div className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--status-danger)', backgroundColor: 'var(--bg-elevated)' }}>
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
