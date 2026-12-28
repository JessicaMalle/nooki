import { useCallback, useEffect, useState } from 'react';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Check,
  FolderSearch,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
} from 'lucide-react';
import { api } from '@/lib/tauri';
import type { RemoteGitChangedFile, RemoteGitStatus } from '@/types';

interface SshGitViewProps {
  hostId: string;
  initialPath: string;
  onNavigateFinder?: (repoPath: string) => void;
  onToast: (msg: string) => void;
}

export function SshGitView({
  hostId,
  initialPath,
  onNavigateFinder,
  onToast,
}: SshGitViewProps) {
  const [repoPath, setRepoPath] = useState(initialPath || '.');
  const [status, setStatus] = useState<RemoteGitStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [lastOutput, setLastOutput] = useState<string | null>(null);

  // Repo discovery
  const [discoveredRepos, setDiscoveredRepos] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);

  // Diff viewer
  const [selectedFile, setSelectedFile] = useState<RemoteGitChangedFile | null>(null);
  const [diffText, setDiffText] = useState<string>('');
  const [diffLoading, setDiffLoading] = useState(false);

  // Commit & branch creation
  const [commitMsg, setCommitMsg] = useState('');
  const [stageAll, setStageAll] = useState(true);
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');

  const loadStatus = useCallback(
    async (targetPath: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.sshGitStatus(hostId, targetPath);
        setStatus(res);
        if (res.is_git_repo) {
          setRepoPath(res.repo_root);
        }
      } catch (e) {
        setError(String(e));
        setStatus(null);
      } finally {
        setLoading(false);
      }
    },
    [hostId]
  );

  useEffect(() => {
    const start = initialPath || '.';
    setRepoPath(start);
    setSelectedFile(null);
    setDiffText('');
    void loadStatus(start);
  }, [hostId, initialPath, loadStatus]);

  const scanRepos = async (root: string) => {
    setScanning(true);
    try {
      const found = await api.sshGitDiscoverRepos(hostId, root);
      setDiscoveredRepos(found);
      if (found.length === 0) {
        onToast(`Aucun dépôt Git trouvé sous ${root}`);
      }
    } catch (e) {
      onToast(String(e));
    } finally {
      setScanning(false);
    }
  };

  const inspectFile = async (file: RemoteGitChangedFile) => {
    if (!status?.is_git_repo) return;
    setSelectedFile(file);
    if (file.status === 'untracked') {
      setDiffText('(Nouveau fichier non suivi par Git — sera ajouté lors du commit)');
      return;
    }
    setDiffLoading(true);
    try {
      const diff = await api.sshGitDiff(hostId, status.repo_root, file.path, file.staged);
      setDiffText(diff || '(Aucune différence affichable)');
    } catch (e) {
      setDiffText(String(e));
    } finally {
      setDiffLoading(false);
    }
  };

  const runGitAction = async (
    label: string,
    fn: () => Promise<string>,
    successMsg?: string
  ) => {
    if (!status?.is_git_repo) return;
    setBusyAction(label);
    try {
      const out = await fn();
      if (out) setLastOutput(out);
      onToast(successMsg ?? `${label} terminé ✨`);
      await loadStatus(status.repo_root);
    } catch (e) {
      onToast(String(e));
    } finally {
      setBusyAction(null);
    }
  };

  const handleDiscard = async (file: RemoteGitChangedFile) => {
    if (!status?.is_git_repo) return;
    const ok = await confirmDialog(
      `Annuler définitivement les modifications sur « ${file.path} » ?`,
      { title: 'Git distant — Annuler', kind: 'warning' }
    );
    if (!ok) return;
    await runGitAction(
      'discard',
      () =>
        api.sshGitDiscardFile(
          hostId,
          status.repo_root,
          file.path,
          file.status === 'untracked'
        ),
      `Modifications annulées sur ${file.path}`
    );
    if (selectedFile?.path === file.path) {
      setSelectedFile(null);
      setDiffText('');
    }
  };

  const handleCommit = async (pushAfter: boolean) => {
    if (!status?.is_git_repo || !commitMsg.trim()) return;
    const msg = commitMsg.trim();
    await runGitAction(
      pushAfter ? 'commit-push' : 'commit',
      () => api.sshGitCommit(hostId, status.repo_root, msg, stageAll, pushAfter),
      pushAfter ? 'Commit & Push effectués ✨' : 'Commit créé ✨'
    );
    setCommitMsg('');
    setSelectedFile(null);
    setDiffText('');
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[var(--bg-canvas)] text-xs">
      {/* Top Repo Path & Discovery Bar */}
      <div
        className="px-4 py-2.5 border-b flex flex-wrap items-center gap-2 shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <form
          className="flex-1 min-w-[220px] flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void loadStatus(repoPath);
          }}
        >
          <GitBranch className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
          <input
            type="text"
            value={repoPath}
            onChange={(e) => setRepoPath(e.target.value)}
            placeholder="Chemin du dépôt Git distant…"
            className="flex-1 px-2.5 py-1.5 rounded-lg border font-mono text-[11.5px] bg-[var(--bg-elevated)] outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <button
            type="submit"
            disabled={loading}
            className="px-3 py-1.5 rounded-lg border bg-[var(--bg-elevated)] hover:border-[var(--accent)] cursor-pointer font-medium"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Ouvrir
          </button>
        </form>

        <button
          type="button"
          disabled={scanning}
          onClick={() => void scanRepos(repoPath || '.')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border bg-[var(--bg-elevated)] hover:border-[var(--accent)] cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
          title="Rechercher les dépôts Git sous ce dossier"
        >
          {scanning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
          ) : (
            <FolderSearch className="w-3.5 h-3.5 text-[var(--accent)]" />
          )}
          Scanner ici
        </button>

        <button
          type="button"
          disabled={scanning}
          onClick={() => void scanRepos('.')}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border bg-[var(--bg-elevated)] hover:border-[var(--accent)] cursor-pointer"
          style={{ borderColor: 'var(--border-subtle)' }}
          title="Rechercher les dépôts Git dans le dossier personnel (~)"
        >
          Scanner ~
        </button>

        <button
          type="button"
          onClick={() => void loadStatus(repoPath)}
          title="Actualiser le statut Git"
          className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Discovered Repos Pills */}
      {discoveredRepos.length > 0 && (
        <div
          className="px-4 py-2 border-b flex items-center gap-1.5 overflow-x-auto shrink-0 scroller"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[10.5px] text-[var(--text-muted)] shrink-0">
            Dépôts trouvés ({discoveredRepos.length}) :
          </span>
          {discoveredRepos.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setRepoPath(r);
                void loadStatus(r);
              }}
              className={`px-2 py-0.5 rounded-md font-mono text-[11px] shrink-0 cursor-pointer border ${
                status?.repo_root === r
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)] font-semibold'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              style={{
                borderColor:
                  status?.repo_root === r ? 'var(--accent)' : 'var(--border-subtle)',
              }}
            >
              {r}
            </button>
          ))}
        </div>
      )}

      {/* Body */}
      {error ? (
        <div className="p-6 text-center text-[var(--status-danger)]">{error}</div>
      ) : loading && !status ? (
        <div className="flex-1 flex items-center justify-center gap-2 text-[var(--text-muted)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
          Analyse du dépôt Git…
        </div>
      ) : !status?.is_git_repo ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
          <GitBranch className="w-8 h-8 text-[var(--text-muted)]" />
          <div className="font-semibold text-sm">Aucun dépôt Git dans « {repoPath} »</div>
          <p className="text-[var(--text-secondary)] max-w-md">
            Navigue dans un projet côté Finder ou clique sur <strong>Scanner ~</strong> pour
            trouver automatiquement tes dépôts Git sur ce serveur.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={() => void scanRepos('.')}
              className="px-4 py-2 rounded-xl font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              Scanner mon dossier personnel (~)
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={() => void scanRepos('/var/www')}
              className="px-4 py-2 rounded-xl border hover:bg-[var(--bg-elevated)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Scanner /var/www
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Sync & Branch Action Strip */}
          <div
            className="px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Branche Git active"
                value={status.branch ?? ''}
                disabled={Boolean(busyAction)}
                onChange={(e) => {
                  const target = e.target.value;
                  if (target && target !== status.branch) {
                    void runGitAction(
                      'checkout',
                      () => api.sshGitCheckout(hostId, status.repo_root, target, false),
                      `Branche « ${target} » activée`
                    );
                  }
                }}
                className="px-2.5 py-1 rounded-lg border font-mono font-semibold text-[11.5px] bg-[var(--bg-surface)] text-[var(--accent)] outline-none cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {status.branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>

              {newBranchOpen ? (
                <form
                  className="inline-flex items-center gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newBranchName.trim()) return;
                    const name = newBranchName.trim();
                    setNewBranchOpen(false);
                    setNewBranchName('');
                    void runGitAction(
                      'checkout-b',
                      () => api.sshGitCheckout(hostId, status.repo_root, name, true),
                      `Branche « ${name} » créée`
                    );
                  }}
                >
                  <input
                    type="text"
                    autoFocus
                    value={newBranchName}
                    onChange={(e) => setNewBranchName(e.target.value)}
                    placeholder="feat/ma-branche"
                    className="w-36 px-2 py-1 rounded-lg border font-mono text-[11px] bg-[var(--bg-surface)] outline-none"
                    style={{ borderColor: 'var(--accent)' }}
                  />
                  <button
                    type="submit"
                    className="px-2 py-1 rounded-lg text-white font-semibold cursor-pointer"
                    style={{ backgroundColor: 'var(--accent-strong)' }}
                  >
                    Créer
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setNewBranchOpen(true)}
                  title="Créer une nouvelle branche"
                  className="p-1 rounded-lg border bg-[var(--bg-surface)] hover:border-[var(--accent)] text-[var(--text-secondary)] cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              )}

              {(status.ahead > 0 || status.behind > 0) && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--bg-surface)] font-mono text-[10.5px]">
                  {status.ahead > 0 && (
                    <span className="text-[var(--status-success)]">↑{status.ahead}</span>
                  )}
                  {status.behind > 0 && (
                    <span className="text-[var(--status-warning)]">↓{status.behind}</span>
                  )}
                </span>
              )}

              {onNavigateFinder && (
                <button
                  type="button"
                  onClick={() => onNavigateFinder(status.repo_root)}
                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] underline cursor-pointer"
                >
                  Ouvrir dans Finder
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  void runGitAction(
                    'fetch',
                    () => api.sshGitFetch(hostId, status.repo_root),
                    'Fetch terminé'
                  )
                }
                className="px-2.5 py-1 rounded-lg border bg-[var(--bg-surface)] hover:border-[var(--accent)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Fetch
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  void runGitAction(
                    'pull',
                    () => api.sshGitPull(hostId, status.repo_root),
                    'Pull effectué ✨'
                  )
                }
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg font-semibold text-white cursor-pointer disabled:opacity-40"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {busyAction === 'pull' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <ArrowDown className="w-3 h-3" />
                )}
                Pull
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  void runGitAction(
                    'push',
                    () => api.sshGitPush(hostId, status.repo_root),
                    'Push effectué ✨'
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border bg-[var(--bg-surface)] hover:border-[var(--accent)] font-medium cursor-pointer disabled:opacity-40"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <ArrowUp className="w-3 h-3" />
                Push
              </button>
              <button
                type="button"
                disabled={Boolean(busyAction) || status.changes.length === 0}
                onClick={() =>
                  void runGitAction(
                    'stash',
                    () => api.sshGitStash(hostId, status.repo_root, 'push'),
                    'Modifications mises de côté (stash)'
                  )
                }
                title="Mettre de côté (git stash)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border bg-[var(--bg-surface)] hover:border-[var(--accent)] disabled:opacity-35 cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Archive className="w-3 h-3" />
                Stash
              </button>
              {status.stash_count > 0 && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    void runGitAction(
                      'stash-pop',
                      () => api.sshGitStash(hostId, status.repo_root, 'pop'),
                      'Stash restauré'
                    )
                  }
                  title="Restaurer le dernier stash"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border bg-[var(--accent-soft)] text-[var(--accent)] font-medium cursor-pointer"
                  style={{ borderColor: 'var(--accent)' }}
                >
                  <ArchiveRestore className="w-3 h-3" />
                  Pop ({status.stash_count})
                </button>
              )}
            </div>
          </div>

          {lastOutput && (
            <div
              className="px-4 py-1.5 border-b font-mono text-[10.5px] text-[var(--text-secondary)] flex items-center justify-between gap-2 shrink-0"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <span className="truncate">{lastOutput}</span>
              <button
                type="button"
                onClick={() => setLastOutput(null)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
              >
                Masquer
              </button>
            </div>
          )}

          {/* Main Split: Changes + Commit (Left) | Diff + History (Right) */}
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Left: Working Tree + Simple Commit */}
            <div
              className="w-[340px] shrink-0 border-r flex flex-col min-h-0 overflow-hidden"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="px-3.5 py-2 border-b flex items-center justify-between shrink-0" style={{ borderColor: 'var(--border-subtle)' }}>
                <span className="font-semibold">
                  Changements ({status.changes.length})
                </span>
                {status.changes.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void runGitAction(
                        'stage-all',
                        () => api.sshGitStage(hostId, status.repo_root, undefined, false),
                        'Tous les fichiers indexés'
                      )
                    }
                    className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    Tout indexer
                  </button>
                )}
              </div>

              <div className="flex-1 overflow-y-auto scroller p-2 flex flex-col gap-1">
                {status.changes.length === 0 ? (
                  <div className="py-10 text-center text-[var(--status-success)] flex flex-col items-center gap-1.5">
                    <Check className="w-5 h-5" />
                    <span>Arbre de travail propre</span>
                  </div>
                ) : (
                  status.changes.map((file) => {
                    const active = selectedFile?.path === file.path;
                    return (
                      <div
                        key={file.path}
                        onClick={() => void inspectFile(file)}
                        className={`group px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 cursor-pointer ${
                          active ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-elevated)]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={file.staged}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() =>
                              void runGitAction(
                                'stage-toggle',
                                () =>
                                  api.sshGitStage(
                                    hostId,
                                    status.repo_root,
                                    file.path,
                                    file.staged
                                  ),
                                file.staged ? 'Retiré de l’index' : 'Ajouté à l’index'
                              )
                            }
                          />
                          <span className="font-mono text-[11px] truncate">{file.path}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <span
                            className="text-[9.5px] font-mono uppercase px-1.5 py-0.5 rounded"
                            style={{
                              backgroundColor: 'var(--bg-elevated)',
                              color:
                                file.status === 'deleted'
                                  ? 'var(--status-danger)'
                                  : file.status === 'untracked'
                                    ? 'var(--status-success)'
                                    : 'var(--status-warning)',
                            }}
                          >
                            {file.status}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDiscard(file);
                            }}
                            title="Annuler les changements"
                            className="hidden group-hover:inline-flex p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--status-danger)] cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Simple Commit Box */}
              <div
                className="p-3 border-t flex flex-col gap-2 shrink-0"
                style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <textarea
                  rows={2}
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  placeholder="Message de commit (ex: fix: mise à jour config nginx)…"
                  className="w-full px-2.5 py-1.5 rounded-xl border bg-[var(--bg-surface)] outline-none resize-none text-xs"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stageAll}
                    onChange={(e) => setStageAll(e.target.checked)}
                  />
                  Inclure tous les changements (git add -A)
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={
                      Boolean(busyAction) || !commitMsg.trim() || status.changes.length === 0
                    }
                    onClick={() => void handleCommit(false)}
                    className="py-1.5 px-2.5 rounded-xl border bg-[var(--bg-surface)] font-semibold hover:border-[var(--accent)] disabled:opacity-40 inline-flex items-center justify-center gap-1 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <GitCommitHorizontal className="w-3.5 h-3.5" />
                    Commit
                  </button>
                  <button
                    type="button"
                    disabled={
                      Boolean(busyAction) || !commitMsg.trim() || status.changes.length === 0
                    }
                    onClick={() => void handleCommit(true)}
                    className="py-1.5 px-2.5 rounded-xl font-semibold text-white disabled:opacity-40 inline-flex items-center justify-center gap-1 cursor-pointer"
                    style={{ backgroundColor: 'var(--accent-strong)' }}
                  >
                    <Send className="w-3 h-3" />
                    Commit & Push
                  </button>
                </div>
              </div>
            </div>

            {/* Right: Colored Diff + Recent Commits */}
            <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
              <div className="flex-1 min-h-0 flex flex-col border-b overflow-hidden" style={{ borderColor: 'var(--border-subtle)' }}>
                <div
                  className="px-4 py-2 border-b text-[11px] font-mono text-[var(--text-muted)] shrink-0"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  {selectedFile ? `Diff : ${selectedFile.path}` : 'Clique sur un fichier modifié pour inspecter le diff'}
                </div>
                <div className="flex-1 overflow-auto scroller p-3 font-mono text-[11px] leading-relaxed bg-[var(--bg-zen)]">
                  {diffLoading ? (
                    <div className="flex items-center gap-2 text-[var(--text-muted)]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                      Chargement du diff…
                    </div>
                  ) : !diffText ? (
                    <div className="text-[var(--text-muted)]">
                      Aucun fichier sélectionné.
                    </div>
                  ) : (
                    diffText.split('\n').map((line, idx) => {
                      const isAdd = line.startsWith('+') && !line.startsWith('+++');
                      const isDel = line.startsWith('-') && !line.startsWith('---');
                      const isHunk = line.startsWith('@@');
                      return (
                        <div
                          key={idx}
                          className="px-2 whitespace-pre"
                          style={{
                            backgroundColor: isAdd
                              ? 'var(--diff-add-bg)'
                              : isDel
                                ? 'var(--diff-del-bg)'
                                : isHunk
                                  ? 'var(--diff-hunk-bg)'
                                  : undefined,
                            color: isAdd
                              ? 'var(--diff-add-text)'
                              : isDel
                                ? 'var(--diff-del-text)'
                                : isHunk
                                  ? 'var(--diff-hunk-text)'
                                  : 'var(--text-primary)',
                          }}
                        >
                          {line || ' '}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Recent Commits */}
              <div className="h-[200px] shrink-0 flex flex-col overflow-hidden bg-[var(--bg-surface)]">
                <div
                  className="px-4 py-1.5 border-b text-[10.5px] font-semibold uppercase tracking-wide text-[var(--text-muted)] shrink-0"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Historique récent ({status.recent_commits.length})
                </div>
                <div className="flex-1 overflow-y-auto scroller p-2 flex flex-col gap-1">
                  {status.recent_commits.map((c) => (
                    <div
                      key={c.hash}
                      className="px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-3 hover:bg-[var(--bg-elevated)]"
                    >
                      <span className="truncate font-medium">{c.message}</span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                        {c.short_hash} · {c.author} · {c.date_relative}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
