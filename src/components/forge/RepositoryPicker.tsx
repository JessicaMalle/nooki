import { useEffect, useState } from 'react';
import { ArrowLeft, FolderOpen, LockKeyhole, Pin, RefreshCw, Search } from 'lucide-react';
import { api, pickDirectory } from '@/lib/tauri';
import type { NookiConfig, RemoteRepoItem } from '@/types';
import { action, ConnectAccount, guidance, inputStyle, primary, type Provider } from './ConnectAccount';

export function sessionKey(config: NookiConfig, provider: Provider | 'url') {
  if (provider === 'url') return provider;
  return [
    provider,
    config[provider].username,
    config.stored_secrets?.[provider],
    provider === 'gitnook' ? config.gitnook.url : '',
  ].join('|');
}
export function remoteKey(url: string) {
  return url
    .trim()
    .replace(/^git@([^:]+):/, '$1/')
    .replace(/^\w+:\/\/(?:[^/]*@)?/, '')
    .replace(/\/$/, '')
    .replace(/\.git$/i, '')
    .toLowerCase();
}
export function filterRepos(repos: RemoteRepoItem[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return repos.filter((repo) => terms.every((t) => repo.full_name.toLowerCase().includes(t)));
}

export async function listAccessible(
  provider: Provider,
  receive: (repos: RemoteRepoItem[]) => void,
  active: () => boolean
) {
  if (provider === 'gitnook') {
    const repos = await api.listGitNookRepos();
    if (active()) receive(repos);
    return;
  }
  const installations = await api.githubInstallations();
  for (const id of installations ?? [null]) {
    for (let page = 1; active(); page++) {
      const rows = await api.githubPage(id, page);
      if (!active()) return;
      receive(rows);
      if (rows.length < 100) break;
    }
  }
}

interface Props {
  config: NookiConfig;
  provider: Provider | 'url';
  onOpen: (id: string) => void;
  onInspect?: (repo: RemoteRepoItem) => void;
  refresh?: number;
}

export function RepositoryPicker({ config, provider, onOpen, onInspect, refresh = 0 }: Props) {
  const [query, setQuery] = useState('');
  const [repos, setRepos] = useState<RemoteRepoItem[]>([]);
  const [local, setLocal] = useState(new Map<string, string>());
  const [url, setUrl] = useState('');
  const [folder, setFolder] = useState('');
  const [parent, setParent] = useState(config.default_clone_dir);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [revision, setRevision] = useState(0);
  const [reconnect, setReconnect] = useState(false);
  const [managing, setManaging] = useState(false);
  useEffect(() => {
    if (!managing) return;
    const refreshAccess = () => {
      setManaging(false);
      setRevision((n) => n + 1);
    };
    window.addEventListener('focus', refreshAccess, { once: true });
    return () => window.removeEventListener('focus', refreshAccess);
  }, [managing]);
  const connected = provider !== 'url' && Boolean(config.stored_secrets?.[provider]);
  const session = provider === 'github' ? config.github_session : config.gitnook_session;
  const shown = filterRepos(repos, query);
  const reload = () => setRevision((i) => i + 1);
  const user = provider === 'url' ? '' : config[provider].username;
  const slug = import.meta.env.VITE_GITHUB_APP_SLUG;
  const manageUrl =
    slug && /^[a-z0-9-]+$/i.test(slug) && config.github_session?.startsWith('app-')
      ? 'https://github.com/apps/' + slug + '/installations/new'
      : 'https://github.com/settings/installations';

  useEffect(() => {
    if (!config.default_clone_dir)
      void api
        .getDefaultCloneDir()
        .then((d) => setParent((p) => p || d))
        .catch((e) => setError(guidance(e)));
  }, [config.default_clone_dir]);

  useEffect(() => {
    if (!connected || reconnect) return;
    let active = true;
    setLoading(true);
    setError('');
    setRepos([]);
    setUrl('');
    setFolder('');
    setLocal(new Map());
    const collected = new Map<string, RemoteRepoItem>();
    void api
      .localRemotes()
      .then((items) => {
        if (active) setLocal(new Map(items.map(([id, key]) => [key, id])));
      })
      .catch(() => {});
    void listAccessible(
      provider,
      (rows) => {
        for (const row of rows) collected.set(remoteKey(row.http_url), row);
        setRepos([...collected.values()]);
      },
      () => active
    )
      .catch((e) => {
        if (active) setError(guidance(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [provider, connected, refresh, revision, reconnect, session]);

  function select(repo: RemoteRepoItem) {
    setError('');
    setUrl(repo.http_url);
    setFolder(repo.name);
    onInspect?.(repo);
  }
  async function clone() {
    if (!url.trim() || !parent.trim()) return;
    setBusy(true);
    setError('');
    try {
      const project = await api.cloneRemoteProject(
        url.trim(),
        parent.trim(),
        folder.trim() ||
          url
            .trim()
            .split(/[/:]/)
            .pop()
            ?.replace(/\.git$/, '') ||
          ''
      );
      onOpen(project.id);
    } catch (e) {
      setError(guidance(e));
    } finally {
      setBusy(false);
    }
  }
  async function pin(repo: RemoteRepoItem) {
    try {
      await api.updateGitNookRepo({ owner: repo.owner, name: repo.name, pinned: !repo.pinned });
      reload();
    } catch (e) {
      setError(guidance(e));
    }
  }
  if (provider !== 'url' && (!connected || reconnect))
    return (
      <>
        {connected && (
          <button className={action + ' self-start'} onClick={() => setReconnect(false)}>
            <ArrowLeft size={14} /> Retour
          </button>
        )}
        <ConnectAccount
          provider={provider}
          onDone={() => {
            setReconnect(false);
            reload();
          }}
        />
      </>
    );
  return (
    <div className="flex flex-col gap-3 text-xs">
      {provider !== 'url' && (
        <>
          <div className="flex gap-2 items-center flex-wrap">
            <span className="font-medium flex-1 truncate">
              {user ? '@' + user : 'Compte connecté'} {provider === 'gitnook' && '· ' + config.gitnook.url}
            </span>
            <button className={action} onClick={() => setReconnect(true)}>
              Changer de compte
            </button>
            <button className={action} onClick={reload} aria-label="Actualiser les dépôts" title="Actualiser">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
          <label className="relative">
            <Search className="absolute left-3 top-2.5 text-[var(--text-muted)]" size={16} />
            <input
              type="search"
              aria-label="Rechercher un dépôt"
              placeholder="Rechercher par nom ou propriétaire"
              className={inputStyle + ' pl-9'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div
            className={
              onInspect
                ? 'flex flex-col gap-1 max-h-[45vh] overflow-y-auto scroller'
                : 'flex flex-col gap-1 max-h-44 overflow-y-auto scroller'
            }
          >
            {shown.map((repo) => {
              const id = local.get(remoteKey(repo.http_url)) || local.get(remoteKey(repo.ssh_url));
              return (
                <div
                  className={
                    'flex gap-2 items-center rounded-xl border p-2.5 ' +
                    (url === repo.http_url
                      ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                      : 'border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]')
                  }
                  key={repo.http_url}
                >
                  <button
                    type="button"
                    className="flex-1 text-left min-w-0 cursor-pointer"
                    onClick={() => (id && !onInspect ? onOpen(id) : id ? onInspect?.(repo) : select(repo))}
                  >
                    <span className="font-semibold block truncate">
                      {repo.is_private && (
                        <LockKeyhole className="inline mr-1" size={12} aria-label="Privé" />
                      )}
                      {repo.full_name}
                    </span>
                    <span className="block truncate text-[var(--text-muted)] mt-1">
                      {[repo.language, repo.default_branch, repo.description].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                  {provider === 'gitnook' && onInspect && (
                    <button title={repo.pinned ? 'Désépingler' : 'Épingler'} onClick={() => pin(repo)}>
                      <Pin size={14} className={repo.pinned ? 'text-[var(--accent)]' : ''} />
                    </button>
                  )}
                  <button className={action} onClick={() => (id ? onOpen(id) : select(repo))}>
                    {id ? 'Ouvrir' : url === repo.http_url ? 'Sélectionné' : 'Choisir'}
                  </button>
                </div>
              );
            })}
          </div>
          <div role="status" className="text-[var(--text-secondary)]">
            {loading
              ? 'Chargement des dépôts…'
              : !error && !shown.length
                ? query
                  ? 'Aucun résultat. Essaie un autre nom ou vérifie les accès.'
                  : 'Aucun dépôt accessible pour ce compte.'
                : ''}
            {provider === 'github' && (
              <button
                className="ml-1 underline cursor-pointer"
                onClick={() => {
                  setManaging(true);
                  void api.terminalOpenExternalUrl(manageUrl).catch(() => {
                    setManaging(false);
                    setError('Ouvre cette adresse dans ton navigateur · ' + manageUrl);
                  });
                }}
              >
                Gérer l’accès sur GitHub
              </button>
            )}
            {provider === 'github' && !loading && !shown.length && (
              <p className="mt-1">
                Pour un dépôt d’équipe, demande à son administrateur d’autoriser Nooki dans l’organisation.
              </p>
            )}
          </div>
        </>
      )}
      {provider === 'url' && (
        <label>
          Adresse HTTPS ou SSH du dépôt
          <input
            className={inputStyle}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setFolder(
                e.target.value
                  .split(/[/:]/)
                  .pop()
                  ?.replace(/\.git$/, '') ?? ''
              );
            }}
            placeholder="https://github.com/équipe/projet.git"
          />
        </label>
      )}
      {(provider === 'url' || url) && (
        <div className="flex flex-col gap-2 rounded-xl bg-[var(--bg-elevated)] p-3">
          {provider !== 'url' && <strong className="truncate">{url}</strong>}
          <label htmlFor="clone-parent">Dossier de destination</label>
          <div className="flex gap-2">
            <input
              id="clone-parent"
              className={inputStyle}
              value={parent}
              onChange={(e) => setParent(e.target.value)}
            />
            <button
              className={action}
              onClick={async () => {
                const dir = await pickDirectory('Choisir la destination');
                if (dir) setParent(dir);
              }}
            >
              <FolderOpen size={15} />
              Parcourir
            </button>
          </div>
          <label>
            Nom du dossier local
            <input className={inputStyle} value={folder} onChange={(e) => setFolder(e.target.value)} />
          </label>
          <button
            className={primary}
            disabled={busy || !url.trim() || !parent.trim() || !folder.trim()}
            onClick={clone}
          >
            {busy ? 'Clonage en cours…' : 'Cloner et ouvrir'}
          </button>
        </div>
      )}
      {error && (
        <div role="alert" className="text-[var(--status-danger)] break-words">
          {error}
          {connected && (
            <button className={action + ' ml-1'} onClick={() => setReconnect(true)}>
              Se reconnecter
            </button>
          )}
        </div>
      )}
    </div>
  );
}
