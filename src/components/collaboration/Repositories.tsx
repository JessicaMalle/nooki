import { useState } from 'react';
import { api, pickDirectory } from '@/lib/tauri';
import type { SpaceEntry } from '@/types';
import { action, primary } from '@/components/forge/ConnectAccount';
import { Comments, createRecord, fieldStyle, type Save } from './SharedWork';
import type { SharedRecord } from './Replica';
import type { Policy, Send } from './Teams';

export interface Repository {
  id: string;
  name: string;
  url: string;
}

export function RepositoryAccess({
  policy,
  update,
}: {
  policy: Policy;
  update: (op: string, extra: object) => void;
}) {
  return (
    <section className="space-y-2 py-2">
      <h4>Dépôts partagés</h4>
      <p>
        Les invités doivent avoir accès au module Git et au dépôt. Leur compte sur la forge reste
        nécessaire pour cloner un dépôt privé.
      </p>
      {policy.repositories.map((repo) => (
        <div key={repo.id}>
          <strong>{repo.name}</strong> · {repo.url}
          {policy.members
            .filter((m) => m.rights.git)
            .map((m) => (
              <label key={m.id} className="block">
                <input
                  type="checkbox"
                  checked={policy.repoAccess.some((a) => a.account === m.id && a.repo === repo.id)}
                  onChange={(e) =>
                    update('repository_access', {
                      account: m.id,
                      repo: repo.id,
                      allow: e.target.checked,
                    })
                  }
                />{' '}
                {m.name}
              </label>
            ))}
        </div>
      ))}
      <form
        className="space-y-1"
        onSubmit={(e) => {
          e.preventDefault();
          update('repository', Object.fromEntries(new FormData(e.currentTarget)));
        }}
      >
        <input
          className={fieldStyle}
          name="name"
          required
          maxLength={100}
          placeholder="Nom du dépôt"
        />
        <input
          className={fieldStyle}
          name="url"
          required
          type="url"
          pattern="https://.+"
          placeholder="URL HTTPS sans jeton"
        />
        <button className={action}>Enregistrer le dépôt sans invité</button>
      </form>
    </section>
  );
}

function Tickets({ records }: { records: SharedRecord[] }) {
  return (
    <select name="ticket" required className={fieldStyle} aria-label="Ticket partagé">
      <option value="">Choisir un ticket synchronisé</option>
      {records
        .filter((t) => t.kind === 'ticket' && t.revision > 0)
        .map((t) => (
          <option key={t.id} value={t.id}>
            {t.fields.number} · {t.fields.title}
          </option>
        ))}
    </select>
  );
}

export function Mandates({ records, send }: { records: SharedRecord[]; send: Send }) {
  const [token, setToken] = useState('');
  const [message, setMessage] = useState('');
  return (
    <details
      className="text-xs space-y-2"
      onToggle={(e) => {
        if (!e.currentTarget.open) setToken('');
      }}
    >
      <summary>Confier un ticket à un agent</summary>
      <p>
        Le mandat permet de lire le titre et la description puis de publier un rapport. Il expire
        dans une heure.
      </p>
      <form
        className="space-y-1"
        onChange={() => {
          setToken('');
          setMessage('');
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          const cancel =
            (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'cancel';
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          setToken('');
          setMessage('');
          try {
            const result = await send<{ token?: string }>({
              ...fields,
              action: cancel ? 'cancel_mandate' : 'mandate',
            });
            setToken(result.token ?? '');
            if (cancel) setMessage('Mandats révoqués.');
          } catch (err) {
            setMessage(String(err));
          }
        }}
      >
        <Tickets records={records} />
        <input
          name="name"
          maxLength={64}
          className={fieldStyle}
          placeholder="Agent"
          defaultValue="Agent"
        />
        <button className={action}>Créer le mandat</button>
        <button value="cancel" className={action}>
          Révoquer les mandats du ticket
        </button>
      </form>
      {token && (
        <label>
          Secret NOOKI_AGENT_TOKEN à transmettre uniquement à l’agent
          <input
            className={fieldStyle}
            readOnly
            type="password"
            value={token}
            onFocus={(e) => e.target.select()}
          />
          <button
            className={action}
            onClick={() =>
              void navigator.clipboard
                .writeText(token)
                .then(() => setMessage('Copié dans le presse-papiers.'))
                .catch((e) => setMessage(String(e)))
            }
          >
            Copier
          </button>
        </label>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}

export async function inspectRoots(roots: SpaceEntry[], selected: string[]) {
  return Promise.all(
    roots.map(async (root) => {
      try {
        if (selected.includes(root.id)) await api.gitFetchAll(root.id);
        const s = await api.getGitRepoStatus(root.id);
        return {
          root,
          branch: s.branch,
          label: `${s.branch} · ↑${s.ahead} ↓${s.behind} · ${s.files.length} fichier(s) modifié(s)`,
        };
      } catch (error) {
        return { root, branch: null, label: String(error) };
      }
    })
  );
}

export function Repositories({
  repositories,
  localId,
  level,
  records,
  save,
}: {
  repositories: Repository[];
  localId: string;
  level: number;
  records: SharedRecord[];
  save: Save;
}) {
  const [roots, setRoots] = useState<Awaited<ReturnType<typeof inspectRoots>>>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<SharedRecord | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  };
  const refresh = async (fetch: string[] = []) => {
    const config = await api.getNookiConfig();
    const layout = config.project_layouts?.[localId];
    const main = config.spaces.filter((s) => s.id === localId && !layout?.managed);
    setRoots(await inspectRoots([...main, ...(layout?.roots ?? [])], fetch));
    setSelected([]);
    setPreview(null);
  };
  return (
    <details className="text-xs space-y-2">
      <summary>Dépôts, publications et revues</summary>
      <fieldset disabled={busy} className="space-y-2 min-w-0">
        <button className={action} onClick={() => void run(() => refresh())}>
          Examiner les dossiers locaux
        </button>
        {roots.map(({ root, label, branch }) => (
          <label className="block" key={root.id}>
            <input
              type="checkbox"
              disabled={branch === null}
              checked={selected.includes(root.id)}
              onChange={(e) =>
                setSelected(
                  e.target.checked
                    ? [...selected, root.id]
                    : selected.filter((id) => id !== root.id)
                )
              }
            />{' '}
            {root.name} · {label}
          </label>
        ))}
        {!!selected.length && (
          <button className={action} onClick={() => void run(() => refresh(selected))}>
            Récupérer les références ({selected.length})
          </button>
        )}
        {repositories.map((repo) => (
          <details key={repo.id}>
            <summary>
              {repo.name} · {repo.url}
            </summary>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const folder = String(new FormData(e.currentTarget).get('folder'));
                void run(async () => {
                  const dir = await pickDirectory('Cloner ' + repo.url + ' dans…');
                  if (!dir) return;
                  await api.cloneRemoteProject(repo.url, dir, folder, localId);
                  await refresh();
                });
              }}
            >
              <input
                required
                name="folder"
                className={fieldStyle}
                placeholder="Nom du dossier local"
              />
              <button className={action}>Cloner et rattacher</button>
            </form>
          </details>
        ))}
        {level >= 3 && !!repositories.length && !!roots.length && (
          <form
            className="space-y-2"
            onChange={() => setPreview(null)}
            onSubmit={(e) => {
              e.preventDefault();
              const fields = Object.fromEntries(new FormData(e.currentTarget)) as Record<
                string,
                string
              >;
              void run(async () => {
                const { root, repo, ticket } = fields;
                const path = fields.path.trim();
                if (path && (!/^(docs\/[\w./-]+|README)\.md$/i.test(path) || path.includes('..')))
                  throw Error('Indique README.md ou un fichier Markdown sous docs/.');
                const commit = (await api.getGitCommitHistory(root, 1))[0]?.hash;
                if (!commit) throw Error('Aucun commit à publier.');
                const branch = (await api.getGitRepoStatus(root)).branch;
                const body = path ? await api.gitFileAtCommit(root, commit, path) : '';
                const title =
                  repositories.find((r) => r.id === repo)?.name + ' · ' + (path || branch);
                setPreview(
                  createRecord('git', { repo, ticket, commit, branch, title, body, path })
                );
              });
            }}
          >
            <select className={fieldStyle} name="root" required aria-label="Dossier local">
              <option value="">Source locale</option>
              {roots
                .filter((r) => r.branch !== null)
                .map(({ root }) => (
                  <option key={root.id} value={root.id}>
                    {root.name}
                  </option>
                ))}
            </select>
            <select className={fieldStyle} name="repo" required aria-label="Dépôt partagé">
              <option value="">Dépôt partagé correspondant</option>
              {repositories.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.url}
                </option>
              ))}
            </select>
            <Tickets records={records} />
            <input
              name="path"
              className={fieldStyle}
              placeholder="Copie Markdown facultative · docs/guide.md"
            />
            <button className={action}>Prévisualiser le dernier commit</button>
          </form>
        )}
        {preview && repositories.some((r) => r.id === preview.fields.repo) && (
          <div>
            <p>Vérifie le dépôt et les données avant de partager cette copie en lecture seule.</p>
            <pre className="whitespace-pre-wrap max-h-56 overflow-auto">
              {JSON.stringify(preview.fields, null, 2)}
            </pre>
            <button
              className={primary}
              onClick={() =>
                void run(async () => {
                  await save(preview);
                  setPreview(null);
                })
              }
            >
              Publier dans Nooki
            </button>
          </div>
        )}
        {message && <p role="alert">{message}</p>}
        {records
          .filter((r) => r.kind === 'git')
          .map((r) => (
            <details key={r.id}>
              <summary>
                {r.fields.title} · {records.find((t) => t.id === r.fields.ticket)?.fields.title}
              </summary>
              <code>
                {r.fields.branch} · {r.fields.commit}
              </code>
              <pre className="whitespace-pre-wrap max-h-56 overflow-auto">{r.fields.body}</pre>
              <Comments item={r} records={records} enabled={level >= 2} save={save} />
            </details>
          ))}
      </fieldset>
    </details>
  );
}
