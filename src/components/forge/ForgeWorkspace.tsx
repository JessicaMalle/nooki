import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Download,
  FileText,
  Folder,
  GitBranch,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Pin,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { MarkdownReader } from '@/components/editor/MarkdownReader';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/tauri';
import type {
  GitNookPatItem,
  GitNookSecurityStatus,
  GitNookSshKeyItem,
  NookiConfig,
  RemoteBlobContent,
  RemoteCommitItem,
  RemoteRepoItem,
  RemoteTreeEntry,
} from '@/types';

interface ForgeWorkspaceProps {
  config: NookiConfig;
  onOpenLocalSpace: (spaceId: string) => void;
  onOpenSettings: () => void;
  onClonedProject: (spaceId: string) => void;
  onToast: (msg: string) => void;
}

export function ForgeWorkspace({
  config,
  onOpenLocalSpace,
  onOpenSettings,
  onClonedProject,
  onToast,
}: ForgeWorkspaceProps) {
  const [tab, setTab] = useState<'gitnook' | 'github' | 'security'>('gitnook');
  const [gnRepos, setGnRepos] = useState<RemoteRepoItem[]>([]);
  const [ghRepos, setGhRepos] = useState<RemoteRepoItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Remote repo browser (read tree + README without cloning!)
  const [selectedRepo, setSelectedRepo] = useState<RemoteRepoItem | null>(null);
  const [remoteTree, setRemoteTree] = useState<RemoteTreeEntry[]>([]);
  const [remoteBlob, setRemoteBlob] = useState<RemoteBlobContent | null>(null);
  const [remoteCommits, setRemoteCommits] = useState<RemoteCommitItem[]>([]);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Security & PATs & SSH keys
  const [security, setSecurity] = useState<GitNookSecurityStatus | null>(null);
  const [tokens, setTokens] = useState<GitNookPatItem[]>([]);
  const [sshKeys, setSshKeys] = useState<GitNookSshKeyItem[]>([]);
  const [newTokenName, setNewTokenName] = useState('');
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [newSshName, setNewSshName] = useState('');
  const [newSshPub, setNewSshPub] = useState('');

  // Create new GitNook repo modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoDesc, setNewRepoDesc] = useState('');
  const [newRepoPrivate, setNewRepoPrivate] = useState(true);
  const [busy, setBusy] = useState(false);

  const hasGitNook = Boolean(config.gitnook.url.trim() && (config.stored_secrets?.gitnook || config.gitnook.token.trim()));

  const loadTab = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'gitnook') {
        if (!hasGitNook) {
          setGnRepos([]);
          return;
        }
        const list = await api.listGitNookRepos();
        setGnRepos(list);
      } else if (tab === 'github') {
        const list = await api.listGitHubRepos();
        setGhRepos(list);
      } else if (tab === 'security' && hasGitNook) {
        const [sec, pats, keys] = await Promise.all([
          api.getGitNookSecurityStatus(),
          api.listGitNookTokens(),
          api.listGitNookSshKeys(),
        ]);
        setSecurity(sec);
        setTokens(pats);
        setSshKeys(keys);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [tab, hasGitNook]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  const inspectGitNookRepo = async (repo: RemoteRepoItem) => {
    setSelectedRepo(repo);
    setRemoteBlob(null);
    setInspectLoading(true);
    try {
      const [tree, commits] = await Promise.all([
        api.getGitNookRemoteTree(repo.owner, repo.name, repo.default_branch),
        api.getGitNookRemoteCommits(repo.owner, repo.name, repo.default_branch),
      ]);
      setRemoteTree(tree);
      setRemoteCommits(commits);
      const readme = tree.find((e) => e.name.toLowerCase() === 'readme.md');
      if (readme) {
        const blob = await api.getGitNookRemoteBlob(
          repo.owner,
          repo.name,
          readme.path,
          repo.default_branch
        );
        setRemoteBlob(blob);
      }
    } catch (e) {
      onToast(String(e));
    } finally {
      setInspectLoading(false);
    }
  };

  const findLocalMatch = (repo: RemoteRepoItem) =>
    config.spaces.find(
      (s) => s.name.toLowerCase() === repo.name.toLowerCase() && s.kind === 'project'
    );

  const cloneDirect = async (repo: RemoteRepoItem) => {
    setBusy(true);
    try {
      const dir = await api.getDefaultCloneDir();
      const summary = await api.cloneRemoteProject(repo.http_url, dir, repo.name);
      onToast(`${repo.name} cloné et ajouté dans Nooki ✨`);
      onClonedProject(summary.id);
    } catch (e) {
      onToast(String(e));
    } finally {
      setBusy(false);
    }
  };

  const reposToDisplay = tab === 'gitnook' ? gnRepos : ghRepos;

  return (
    <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)]">
      {/* Forge Header — uniform h-[52px] 3-column grid */}
      <header
        className="h-[52px] px-5 border-b grid items-center gap-3 shrink-0 select-none"
        style={{
          gridTemplateColumns: 'minmax(0, 1fr) auto minmax(0, 1fr)',
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Globe className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-[13.5px] tracking-tight">Forge</span>
          {hasGitNook && (
            <span className="text-[11px] font-mono text-[var(--text-muted)] truncate hidden xl:inline">
              {config.gitnook.url}
            </span>
          )}
        </div>

        <nav
          aria-label="Onglets Forge"
          className="inline-flex p-1 rounded-xl border text-xs justify-self-center"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          {(
            [
              ['gitnook', 'GitNook Server'],
              ['github', 'GitHub'],
              ['security', 'Sécurité & Clés'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className={`px-3 py-1 rounded-lg font-medium transition-all cursor-pointer ${
                tab === id
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="flex items-center justify-end gap-1.5 justify-self-end">
          {tab === 'gitnook' && hasGitNook && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="h-8 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Nouveau dépôt
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadTab()}
            aria-label="Actualiser la Forge"
            title="Actualiser"
            className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Body */}
      {tab === 'security' ? (
        <div className="flex-1 overflow-y-auto scroller p-6">
          {!hasGitNook ? (
            <div className="max-w-md mx-auto text-center py-12 flex flex-col gap-3 items-center">
              <Shield className="w-8 h-8 text-[var(--accent)]" />
              <p className="text-sm text-[var(--text-secondary)]">
                Configure ton serveur GitNook dans les Paramètres pour gérer tes tokens PAT, clés
                SSH et le statut 2FA.
              </p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                Ouvrir les Paramètres
              </button>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto flex flex-col gap-6 text-xs">
              {security && (
                <div className="grid grid-cols-3 gap-3">
                  <div
                    className="rounded-2xl border p-4"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="text-[var(--text-muted)]">2FA TOTP</div>
                    <div className="text-base font-bold mt-1 flex items-center gap-1.5">
                      <ShieldCheck
                        className="w-4 h-4"
                        style={{
                          color: security.totp_enabled
                            ? 'var(--status-success)'
                            : 'var(--status-warning)',
                        }}
                      />
                      {security.totp_enabled ? 'Actif' : 'Non activé'}
                    </div>
                  </div>
                  <div
                    className="rounded-2xl border p-4"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="text-[var(--text-muted)]">Tokens PAT</div>
                    <div className="text-base font-bold mt-1">{tokens.length}</div>
                  </div>
                  <div
                    className="rounded-2xl border p-4"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="text-[var(--text-muted)]">Clés SSH</div>
                    <div className="text-base font-bold mt-1">{sshKeys.length}</div>
                  </div>
                </div>
              )}

              {/* PAT Manager */}
              <div
                className="rounded-2xl border p-4 flex flex-col gap-3"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="font-semibold text-sm flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[var(--accent)]" />
                  Tokens d'accès HTTP (PAT)
                </div>
                <form
                  className="flex gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newTokenName.trim()) return;
                    const tok = await api.createGitNookToken(newTokenName.trim(), 90);
                    setCreatedToken(tok);
                    setNewTokenName('');
                    await loadTab();
                  }}
                >
                  <input
                    type="text"
                    value={newTokenName}
                    onChange={(e) => setNewTokenName(e.target.value)}
                    placeholder="Nom du nouveau token (ex: macbook-pro)…"
                    className="flex-1 px-3 py-1.5 rounded-xl border bg-[var(--bg-elevated)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 rounded-xl font-semibold text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--accent-strong)' }}
                  >
                    Créer (90j)
                  </button>
                </form>
                {createdToken && (
                  <div
                    className="p-3 rounded-xl font-mono text-[11px] break-all"
                    style={{ backgroundColor: 'var(--accent-soft)' }}
                  >
                    Nouveau token (copie-le maintenant) : <strong>{createdToken}</strong>
                  </div>
                )}
                {tokens.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between px-3 py-2 rounded-xl border"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div>
                      <div className="font-semibold">{t.name}</div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)]">
                        {t.prefix} · expire : {t.expires_at ?? 'jamais'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteGitNookToken(t.id);
                        await loadTab();
                      }}
                      className="p-1.5 rounded-lg text-[var(--status-danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              {/* SSH Keys */}
              <div
                className="rounded-2xl border p-4 flex flex-col gap-3"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="font-semibold text-sm">Clés SSH</div>
                <form
                  className="flex flex-col gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newSshName.trim() || !newSshPub.trim()) return;
                    await api.addGitNookSshKey(newSshName.trim(), newSshPub.trim());
                    setNewSshName('');
                    setNewSshPub('');
                    await loadTab();
                  }}
                >
                  <input
                    type="text"
                    value={newSshName}
                    onChange={(e) => setNewSshName(e.target.value)}
                    placeholder="Libellé de la clé"
                    className="px-3 py-1.5 rounded-xl border bg-[var(--bg-elevated)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <textarea
                    rows={2}
                    value={newSshPub}
                    onChange={(e) => setNewSshPub(e.target.value)}
                    placeholder="ssh-ed25519 AAAA..."
                    className="px-3 py-1.5 rounded-xl border bg-[var(--bg-elevated)] font-mono"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button
                    type="submit"
                    className="self-start px-3.5 py-1.5 rounded-xl font-semibold text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--accent-strong)' }}
                  >
                    Ajouter clé SSH
                  </button>
                </form>
                {sshKeys.map((k) => (
                  <div
                    key={k.id}
                    className="flex items-center justify-between px-3 py-2 rounded-xl border"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div>
                      <div className="font-semibold">{k.name}</div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)]">
                        {k.fingerprint}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteGitNookSshKey(k.id);
                        await loadTab();
                      }}
                      className="p-1.5 rounded-lg text-[var(--status-danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Remote Repo List */}
          <div className="w-[420px] shrink-0 border-r overflow-y-auto scroller p-4 flex flex-col gap-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
            {tab === 'gitnook' && !hasGitNook && (
              <div className="p-6 text-center flex flex-col items-center gap-3 text-xs text-[var(--text-secondary)]">
                <Globe className="w-7 h-7 text-[var(--accent)]" />
                <span>Connecte ton serveur GitNook self-hosted dans les Paramètres.</span>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="px-4 py-2 rounded-xl font-semibold text-white cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-strong)' }}
                >
                  Configurer GitNook
                </button>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-xl text-xs bg-[var(--bg-elevated)]" style={{ color: 'var(--status-danger)' }}>
                {error}
              </div>
            )}

            {reposToDisplay.map((repo) => {
              const local = findLocalMatch(repo);
              const isSelected = selectedRepo?.full_name === repo.full_name;
              return (
                <div
                  key={`${repo.provider}:${repo.full_name}`}
                  className={`rounded-2xl border p-3.5 flex flex-col gap-2 transition-colors ${
                    isSelected ? 'ring-1 ring-[var(--accent)]' : 'hover:border-[var(--border-strong)]'
                  }`}
                  style={{
                    backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (repo.provider === 'gitnook') void inspectGitNookRepo(repo);
                        else setSelectedRepo(repo);
                      }}
                      className="text-left min-w-0 cursor-pointer"
                    >
                      <div className="text-sm font-semibold truncate flex items-center gap-1.5">
                        {repo.is_private ? (
                          <Lock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        ) : (
                          <Unlock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        )}
                        {repo.full_name}
                      </div>
                      {repo.description && (
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5 line-clamp-2">
                          {repo.description}
                        </p>
                      )}
                    </button>

                    {repo.provider === 'gitnook' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.updateGitNookRepo({
                            owner: repo.owner,
                            name: repo.name,
                            pinned: !repo.pinned,
                          });
                          await loadTab();
                        }}
                        title={repo.pinned ? 'Désépingler sur GitNook' : 'Épingler sur GitNook'}
                        className={`p-1 rounded-lg hover:bg-[var(--bg-elevated)] cursor-pointer ${
                          repo.pinned ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[10px] font-mono text-[var(--text-muted)]">
                      {repo.default_branch}
                      {repo.language ? ` · ${repo.language}` : ''}
                    </span>
                    {local ? (
                      <button
                        type="button"
                        onClick={() => onOpenLocalSpace(local.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                        style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--status-success)' }}
                      >
                        <Check className="w-3 h-3" />
                        Ouvrir localement
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void cloneDirect(repo)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-white cursor-pointer"
                        style={{ backgroundColor: 'var(--accent-strong)' }}
                      >
                        <Download className="w-3 h-3" />
                        Cloner
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Remote Inspector Pane */}
          <div className="flex-1 min-w-0 overflow-y-auto scroller p-6">
            {!selectedRepo ? (
              <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                Clique sur un dépôt GitNook pour inspecter ses fichiers, son README et ses commits
                sans le cloner.
              </div>
            ) : inspectLoading ? (
              <div className="h-full flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                Chargement du dépôt distant…
              </div>
            ) : (
              <div className="max-w-3xl mx-auto flex flex-col gap-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold">{selectedRepo.full_name}</h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {selectedRepo.description || 'Aucune description'}
                    </p>
                  </div>
                  <span className="text-xs font-mono text-[var(--text-muted)]">
                    <GitBranch className="w-3.5 h-3.5 inline mr-1" />
                    {selectedRepo.default_branch}
                  </span>
                </div>

                {remoteTree.length > 0 && (
                  <div
                    className="rounded-2xl border p-3 grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    {remoteTree.map((entry) => (
                      <button
                        key={entry.path}
                        type="button"
                        onClick={async () => {
                          if (entry.kind === 'blob') {
                            const blob = await api.getGitNookRemoteBlob(
                              selectedRepo.owner,
                              selectedRepo.name,
                              entry.path,
                              selectedRepo.default_branch
                            );
                            setRemoteBlob(blob);
                          }
                        }}
                        className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] truncate text-left cursor-pointer"
                      >
                        {entry.kind === 'tree' ? (
                          <Folder className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                        )}
                        <span className="truncate font-mono text-[11px]">{entry.name}</span>
                      </button>
                    ))}
                  </div>
                )}

                {remoteBlob && !remoteBlob.is_binary && (
                  <div
                    className="rounded-2xl border p-5"
                    style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="text-xs font-mono text-[var(--text-muted)] mb-3">
                      {remoteBlob.path}
                    </div>
                    {remoteBlob.path.toLowerCase().endsWith('.md') ? (
                      <MarkdownReader
                        body={remoteBlob.content}
                        repoPath=""
                        relPath={remoteBlob.path}
                      />
                    ) : (
                      <pre className="text-xs font-mono overflow-x-auto whitespace-pre-wrap">
                        {remoteBlob.content}
                      </pre>
                    )}
                  </div>
                )}

                {remoteCommits.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <div className="text-xs font-semibold text-[var(--text-muted)]">
                      Derniers commits
                    </div>
                    {remoteCommits.slice(0, 8).map((c) => (
                      <div
                        key={c.hash}
                        className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl border text-xs"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-subtle)',
                        }}
                      >
                        <span className="truncate">{c.message}</span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                          {c.short_hash} · {c.author}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create Remote GitNook Repo Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nouveau dépôt sur GitNook"
        maxWidth="max-w-md"
      >
        <form
          className="p-5 flex flex-col gap-3 text-xs"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newRepoName.trim()) return;
            setBusy(true);
            try {
              await api.createGitNookRepo(newRepoName.trim(), newRepoDesc.trim(), newRepoPrivate);
              setCreateOpen(false);
              setNewRepoName('');
              setNewRepoDesc('');
              onToast('Dépôt créé sur GitNook ✨');
              await loadTab();
            } catch (err) {
              onToast(String(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <input
            type="text"
            value={newRepoName}
            onChange={(e) => setNewRepoName(e.target.value)}
            placeholder="Nom du dépôt (ex: mon-projet)"
            className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <input
            type="text"
            value={newRepoDesc}
            onChange={(e) => setNewRepoDesc(e.target.value)}
            placeholder="Description"
            className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={newRepoPrivate}
              onChange={(e) => setNewRepoPrivate(e.target.checked)}
            />
            Dépôt privé
          </label>
          <button
            type="submit"
            disabled={busy || !newRepoName.trim()}
            className="self-end px-4 py-2 rounded-xl font-semibold text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            Créer
          </button>
        </form>
      </Modal>
    </div>
  );
}
