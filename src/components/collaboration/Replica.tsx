import { invoke } from '@tauri-apps/api/core';

export type Scope = [string, string, string];
export interface SharedRecord {
  id: string;
  kind: string;
  revision: number;
  fields: Record<string, string>;
  deleted: boolean;
}
interface Pending {
  attempts: number;
  change: { key: string; edit: SharedRecord; base: SharedRecord | null; dependencies: string[] };
  blocked:
    | { status: 'conflict'; value: SharedRecord }
    | { status: 'rejected'; value: string }
    | null;
}
export interface Replica {
  confirmed: Record<string, SharedRecord>;
  cursor: string;
  pending: Pending[];
}
type Action =
  | { type: 'read' }
  | { type: 'import'; records: SharedRecord[] }
  | { type: 'retry' | 'discard'; key: string }
  | { type: 'edit'; record: SharedRecord; dependencies?: string[] }
  | { type: 'resolve'; key: string; record: SharedRecord; revision: number };
export const local = (scope: Scope, action: Action) =>
  invoke<Replica>('collaboration_local', { scope, action });

export function visibleRecords(replica: Replica) {
  const view = new Map(Object.entries(replica.confirmed));
  const hidden = new Set<string>();
  for (const { change, blocked } of replica.pending) {
    if (blocked?.status === 'rejected' || change.dependencies.some((k) => hidden.has(k)))
      hidden.add(change.key);
    else view.set(change.edit.id, change.edit);
  }
  return [...view.values()].filter((r) => !r.deleted);
}

export function combineFields(
  base: SharedRecord | null,
  local: SharedRecord,
  remote: SharedRecord,
  choices: FormData
) {
  const fields = { ...remote.fields };
  for (const key of new Set([...Object.keys(local.fields), ...Object.keys(remote.fields)])) {
    if (['author', 'number', 'module', 'parent', 'repo', 'internal'].includes(key)) continue;
    if (
      choices.get(key) === 'local' ||
      (choices.get(key) === null && base?.fields[key] === remote.fields[key])
    ) {
      if (local.fields[key] === undefined) delete fields[key];
      else fields[key] = local.fields[key];
    }
  }
  return { ...remote, fields };
}

export function Queue({
  replica,
  online,
  resolve,
  retry,
  review,
}: {
  review?: (type: 'retry' | 'discard', key: string) => void;
  replica: Replica;
  online: boolean;
  resolve: (key: string, record: SharedRecord) => void;
  retry: () => void;
}) {
  const conflicts = replica.pending.filter((p) => p.blocked?.status === 'conflict').length;
  return (
    <section className="text-xs border-b border-[var(--border-subtle)] py-2">
      <div className="flex items-center gap-2">
        <span role="status">
          {!online
            ? 'Hors ligne'
            : replica.pending.length
              ? 'Enregistré sur ce poste'
              : 'Synchronisé'}{' '}
          · {replica.pending.length} en attente · {conflicts} conflit(s)
        </span>
        <button className="ml-auto text-[var(--accent)]" onClick={retry}>
          Réessayer
        </button>
      </div>
      {replica.pending.map(({ change, blocked, attempts }) => (
        <details key={change.key} open={!!blocked}>
          <summary>
            {change.edit.fields.title ?? change.edit.kind} · {attempts} tentative(s)
          </summary>
          {blocked?.status === 'rejected' && (
            <>
              <p>Envoi suspendu · {blocked.value}</p>
              <pre className="whitespace-pre-wrap break-words">
                {JSON.stringify(change.edit.fields, null, 2)}
              </pre>
              {review && (
                <button className="mr-3 underline" onClick={() => review('retry', change.key)}>
                  Renvoyer ce brouillon
                </button>
              )}
            </>
          )}
          {review && (blocked || change.dependencies.length > 0) && (
            <details>
              <summary>Abandonner ce brouillon</summary>
              <button className="underline" onClick={() => review('discard', change.key)}>
                Confirmer la suppression locale
              </button>
            </details>
          )}
          {blocked?.status === 'conflict' && (
            <div className="grid grid-cols-3 gap-3 p-2">
              {[change.base, change.edit, blocked.value].map((record, index) => (
                <div className="min-w-0" key={index}>
                  <strong>{['Base', 'Ma version', 'Serveur'][index]}</strong>
                  <pre className="whitespace-pre-wrap break-words">
                    {record?.deleted ? 'Supprimé' : JSON.stringify(record?.fields, null, 2)}
                  </pre>
                  {index > 0 && record && (
                    <button
                      className="text-[var(--accent)]"
                      onClick={() => resolve(change.key, record)}
                    >
                      {index === 1 ? 'Garder ma version' : 'Garder la version serveur'}
                    </button>
                  )}
                </div>
              ))}
              {!change.edit.deleted && !blocked.value.deleted && (
                <form
                  className="col-span-3 space-y-2"
                  key={blocked.value.revision}
                  onSubmit={(e) => {
                    e.preventDefault();
                    resolve(
                      change.key,
                      combineFields(
                        change.base,
                        change.edit,
                        blocked.value,
                        new FormData(e.currentTarget)
                      )
                    );
                  }}
                >
                  {[
                    ...new Set([
                      ...Object.keys(change.edit.fields),
                      ...Object.keys(blocked.value.fields),
                    ]),
                  ]
                    .filter(
                      (k) =>
                        !['author', 'number', 'module', 'parent', 'repo', 'internal'].includes(k) &&
                        change.edit.fields[k] !== blocked.value.fields[k]
                    )
                    .map((k) => (
                      <label key={k} className="block">
                        {k}{' '}
                        <select
                          className="bg-[var(--bg-elevated)]"
                          name={k}
                          defaultValue={
                            change.base?.fields[k] === blocked.value.fields[k] ? 'local' : 'remote'
                          }
                        >
                          <option value="local">Ma version</option>
                          <option value="remote">Serveur</option>
                        </select>
                      </label>
                    ))}
                  <button className="underline">Combiner les champs sélectionnés</button>
                </form>
              )}
            </div>
          )}
        </details>
      ))}
    </section>
  );
}
