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

const FIELD_LABELS: Record<string, string> = {
  title: 'Titre',
  status: 'Statut / Colonne',
  priority: 'Priorité',
  assignee: 'Responsable',
  description: 'Description',
  sprint: 'Sprint',
  body: 'Contenu Markdown',
  done: 'Terminé',
  ticketType: 'Type',
  labels: 'Étiquettes',
  dueDate: 'Échéance',
  storyPoints: 'Points',
};

function formatFieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? key;
}

function renderRecordFields(record: SharedRecord | null, compareAgainst?: SharedRecord | null) {
  if (!record) {
    return <p className="text-[11px] text-[var(--text-muted)] italic">Création initiale (aucune base)</p>;
  }
  if (record.deleted) {
    return (
      <p className="text-[11px] font-semibold" style={{ color: 'var(--status-danger)' }}>
        Supprimé
      </p>
    );
  }
  const entries = Object.entries(record.fields).filter(
    ([k]) => !['author', 'module', 'parent', 'repo', 'internal'].includes(k)
  );
  if (entries.length === 0) {
    return <p className="text-[11px] text-[var(--text-muted)] italic">Aucun champ modifié</p>;
  }
  return (
    <dl className="space-y-1 text-[11px]">
      {entries.map(([k, v]) => {
        const differs = compareAgainst && !compareAgainst.deleted && compareAgainst.fields[k] !== v;
        return (
          <div
            key={k}
            className={`rounded-md px-2 py-1 ${differs ? 'ring-1 ring-[var(--accent)] bg-[var(--accent-soft)]/50' : 'bg-[var(--bg-canvas)]'}`}
          >
            <dt className="text-[10px] font-semibold text-[var(--text-muted)]">
              {formatFieldLabel(k)}
            </dt>
            <dd className="whitespace-pre-wrap break-words text-[var(--text-primary)]">
              {v || '—'}
            </dd>
          </div>
        );
      })}
    </dl>
  );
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
    <section className="text-xs rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span
          className="w-2 h-2 rounded-full shrink-0"
          style={{
            backgroundColor: conflicts
              ? 'var(--status-danger)'
              : !online
                ? 'var(--status-warning)'
                : 'var(--status-success)',
          }}
          aria-hidden="true"
        />
        <span role="status" className="font-medium">
          {!online
            ? 'Hors ligne'
            : replica.pending.length
              ? 'Enregistré sur ce poste'
              : 'Synchronisé'}{' '}
          · {replica.pending.length} en attente · {conflicts} conflit(s)
        </span>
        <button
          type="button"
          className="ml-auto px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] text-[var(--accent)] font-medium cursor-pointer"
          onClick={retry}
        >
          Réessayer
        </button>
      </div>
      {replica.pending.map(({ change, blocked, attempts }) => (
        <details
          key={change.key}
          open={!!blocked}
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-2.5 space-y-2"
        >
          <summary className="cursor-pointer font-medium">
            {change.edit.fields.title ?? change.edit.kind} · {attempts} tentative(s)
            {blocked?.status === 'conflict' ? ' · Conflit à arbitrer' : ''}
            {blocked?.status === 'rejected' ? ' · Envoi suspendu' : ''}
          </summary>
          {blocked?.status === 'rejected' && (
            <div className="space-y-2 pt-1">
              <p className="font-medium" style={{ color: 'var(--status-warning)' }}>
                Envoi suspendu · {blocked.value}
              </p>
              {renderRecordFields(change.edit)}
              {review && (
                <button
                  type="button"
                  className="mr-3 px-2.5 py-1 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] font-medium cursor-pointer"
                  onClick={() => review('retry', change.key)}
                >
                  Renvoyer ce brouillon
                </button>
              )}
            </div>
          )}
          {review && (blocked || change.dependencies.length > 0) && (
            <details className="pt-1">
              <summary className="cursor-pointer text-[var(--text-secondary)]">
                Abandonner ce brouillon
              </summary>
              <button
                type="button"
                className="mt-1.5 px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-surface)] cursor-pointer"
                style={{ color: 'var(--status-danger)' }}
                onClick={() => review('discard', change.key)}
              >
                Confirmer la suppression locale
              </button>
            </details>
          )}
          {blocked?.status === 'conflict' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-2">
              {[change.base, change.edit, blocked.value].map((record, index) => (
                <div
                  className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 flex flex-col justify-between gap-2"
                  key={index}
                >
                  <div className="space-y-1.5">
                    <strong className="block text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                      {['Base commune', 'Ma version', 'Serveur'][index]}
                    </strong>
                    {renderRecordFields(
                      record,
                      index === 1 ? blocked.value : index === 2 ? change.edit : null
                    )}
                  </div>
                  {index > 0 && record && (
                    <button
                      type="button"
                      className="self-start px-2.5 py-1 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] font-medium cursor-pointer"
                      onClick={() => resolve(change.key, record)}
                    >
                      {index === 1 ? 'Garder ma version' : 'Garder la version serveur'}
                    </button>
                  )}
                </div>
              ))}
              {!change.edit.deleted && !blocked.value.deleted && (
                <form
                  className="md:col-span-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 space-y-2"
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
                  <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                    Ou fusionner champ par champ :
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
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
                        <label
                          key={k}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5"
                        >
                          <span className="font-medium">{formatFieldLabel(k)}</span>
                          <select
                            className="px-2 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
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
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg font-medium text-white cursor-pointer"
                    style={{ backgroundColor: 'var(--accent-strong)' }}
                  >
                    Combiner les champs sélectionnés
                  </button>
                </form>
              )}
            </div>
          )}
        </details>
      ))}
    </section>
  );
}
