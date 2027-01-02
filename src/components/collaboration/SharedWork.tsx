import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { onCollabSignal, synchronize, rememberScope } from './sync';
import { LocalCopies } from './LocalCopies';
import { action, primary } from '@/components/forge/ConnectAccount';
import {
  local,
  Queue,
  visibleRecords,
  type Scope,
  type SharedRecord,
  type Replica,
} from './Replica';
import type { Connection, Rights, Send } from './Teams';
import { Contents } from './Contents';
import { FollowPage } from './FollowPage';
import { Discussion, Inbox } from './Discussion';
import { Planning, workflow } from './Planning';
import { BoardLink } from './BoardLink';
import { Repositories, Mandates, type Repository } from './Repositories';

export type Save = (record: SharedRecord) => Promise<void>;
export function createRecord(kind: string, fields: Record<string, string>): SharedRecord {
  return { kind, id: crypto.randomUUID(), revision: 0, deleted: false, fields };
}
export const fieldStyle =
  'min-w-0 w-full text-xs p-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]';
export function Comments({
  item,
  records,
  save,
  enabled,
}: {
  item: SharedRecord;
  records: SharedRecord[];
  save: Save;
  enabled: boolean;
}) {
  const [text, set] = useState('');
  return (
    <div className="space-y-2">
      {records
        .filter((r) => r.kind === 'comment' && r.fields.parent === item.id)
        .map((r) => (
          <p
            className="p-2 rounded bg-[var(--bg-elevated)] whitespace-pre-wrap break-words"
            key={r.id}
          >
            {r.fields.title}
          </p>
        ))}
      {enabled && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!text.trim()) return;
            await save(
              createRecord('comment', {
                title: text.trim(),
                parent: item.id,
                module: item.kind,
                ...(item.kind === 'git' ? { repo: item.fields.repo } : {}),
              })
            );
            set('');
          }}
        >
          <input
            className={fieldStyle}
            maxLength={500}
            placeholder="Commenter puis Entrée"
            value={text}
            onChange={(e) => set(e.target.value)}
          />
        </form>
      )}
    </div>
  );
}

export function Board({
  records,
  save,
  level,
}: {
  records: SharedRecord[];
  save: Save;
  level: number;
}) {
  const [sprint, setSprint] = useState('');
  const { columns, limits, sprints, labels } = workflow(records);
  const available = sprints.filter((s) => s.fields.state !== 'closed');
  const [title, setTitle] = useState('');
  const items = records.filter(
    (r) => r.kind === 'ticket' && (!sprint || r.fields.sprint === sprint)
  );
  return (
    <section className="space-y-3">
      {level >= 4 && <Planning records={records} save={save} />}
      <div className="flex gap-2">
        {level >= 3 && (
          <form
            className="flex gap-2 flex-1"
            onSubmit={async (e) => {
              e.preventDefault();
              if (title.trim()) {
                await save(
                  createRecord('ticket', {
                    title: title.trim(),
                    status: 'backlog',
                    sprint: available.some((s) => s.id === sprint) ? sprint : '',
                  })
                );
                setTitle('');
              }
            }}
          >
            <input
              required
              className={fieldStyle}
              placeholder="Nouveau ticket partagé"
              maxLength={500}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <button className={primary}>Ajouter</button>
          </form>
        )}
        <select
          aria-label="Sprint"
          className={fieldStyle + ' max-w-40'}
          value={sprint}
          onChange={(e) => setSprint(e.target.value)}
        >
          <option value="">Tous les sprints</option>
          {[...labels].map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-2 grid-cols-2 md:grid-cols-4">
        {Object.entries(columns).map(([id, label]) => (
          <div key={id} className="rounded-xl p-2 bg-[var(--bg-elevated)] space-y-2">
            <h3 className="font-medium text-xs px-1">
              {label} · {items.filter((t) => t.fields.status === id).length}
              {limits[id] ? '/' + limits[id] : ''}
            </h3>
            {items
              .filter((t) => t.fields.status === id)
              .map((t) => (
                <article
                  key={t.id}
                  className="bg-[var(--bg-surface)] p-2 space-y-2 rounded-lg text-xs break-words"
                >
                  <span className="text-[var(--text-muted)]">
                    {t.fields.number ?? '~' + t.id.slice(0, 6)} {t.fields.assignee}
                  </span>
                  <p className="font-medium">{t.fields.title}</p>
                  {t.fields.blockedBy
                    ?.split(',')
                    .map((id) => records.find((r) => r.kind === 'ticket' && r.id === id))
                    .filter(Boolean)
                    .map((r) => (
                      <p key={r!.id}>
                        Dépend de {r!.fields.number} · {r!.fields.title}
                      </p>
                    ))}
                  <select
                    className={fieldStyle}
                    aria-label={'Statut · ' + t.fields.title}
                    disabled={level < 3}
                    value={id}
                    onChange={(e) =>
                      void save({ ...t, fields: { ...t.fields, status: e.target.value } })
                    }
                  >
                    {Object.entries(columns).map(([k, v]) => (
                      <option value={k} key={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                  <details>
                    <summary>Détails et commentaires</summary>
                    <form
                      className="space-y-1 py-2"
                      key={t.revision}
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const data = new FormData(e.currentTarget);
                        await save({
                          ...t,
                          fields: {
                            ...t.fields,
                            ...(Object.fromEntries(data) as Record<string, string>),
                          },
                        });
                      }}
                    >
                      {Object.entries({
                        title: 'Titre',
                        assignee: 'Responsable',
                        priority: 'Priorité',
                        description: 'Description',
                      }).map(([k, v]) => (
                        <label key={k} className="block">
                          {v}
                          <input
                            className={fieldStyle}
                            disabled={level < 3}
                            name={k}
                            defaultValue={t.fields[k] ?? ''}
                          />
                        </label>
                      ))}
                      <label>
                        Sprint
                        <select
                          className={fieldStyle}
                          name="sprint"
                          disabled={level < 3}
                          defaultValue={t.fields.sprint ?? ''}
                        >
                          <option value="">Sans sprint</option>
                          {[...labels]
                            .filter(
                              ([id]) => id === t.fields.sprint || available.some((s) => s.id === id)
                            )
                            .map(([id, title]) => (
                              <option key={id} value={id}>
                                {title}
                              </option>
                            ))}
                        </select>
                      </label>
                      {level >= 3 && <button className={action}>Enregistrer</button>}
                    </form>
                    <Comments item={t} save={save} records={records} enabled={level >= 2} />
                  </details>
                </article>
              ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export function SharedWork({
  connection,
  project,
  localId,
  send,
}: {
  connection: Connection;
  project: string;
  localId: string;
  send: Send;
}) {
  const scope = useMemo<Scope>(
    () => [connection.origin, connection.user, project],
    [connection, project]
  );
  const cache = JSON.stringify(scope) + '.rights';
  const [rights, setRights] = useState<Rights>(() =>
    JSON.parse(localStorage.getItem(cache) ?? '{}')
  );
  const [replica, setReplica] = useState<Replica>({ confirmed: {}, pending: [], cursor: '' });
  const [online, setOnline] = useState(false);
  const [error, setError] = useState('');
  const [task, setTask] = useState('');
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const lock = useRef(false);
  const sync = useCallback(
    async (force = false) => {
      if (lock.current) return;
      lock.current = true;
      try {
        const data = await synchronize(scope, connection.device, force);
        setRepositories(data.repositories);
        const levels = data.archived
          ? Object.fromEntries(
              Object.keys(data.rights).map((k) => [k, data.rights[k as keyof Rights] ? 1 : 0])
            )
          : data.rights;
        setRights(levels);
        setOnline(true);
        setError('');
        setReplica(data.replica);
      } catch (e) {
        setOnline(false);
        if (
          ['Accès retiré', 'Session expirée', 'Accès refusé', 'Session introuvable'].includes(
            String(e)
          )
        ) {
          setRights({});
          setRepositories([]);
          localStorage.removeItem(cache);
        }
        setError(String(e));
        try {
          setReplica(await local(scope, { type: 'read' }));
        } catch (readError) {
          setError(String(readError));
        }
      } finally {
        lock.current = false;
      }
    },
    [scope, connection.device, cache]
  );
  useEffect(() => {
    let active = true;
    void local(scope, { type: 'read' })
      .then((data) => {
        if (active) setReplica(data);
      })
      .catch((e) => setError(String(e)))
      .finally(() => {
        if (active) void sync();
      });
    const release = rememberScope(scope, connection.device);
    const unlistenPush = onCollabSignal((payload) => {
      if (
        (!payload.project || payload.project === project) &&
        (!payload.origin || payload.origin === connection.origin)
      ) {
        void sync();
      }
    });
    const timer = setInterval(() => void sync(), 30000);
    const reconnect = () => void sync(true);
    window.addEventListener('online', reconnect);
    return () => {
      active = false;
      release();
      unlistenPush();
      clearInterval(timer);
      window.removeEventListener('online', reconnect);
    };
  }, [scope, sync, connection.device, connection.origin, project]);
  const save: Save = async (record) => {
    const parents = [
      record.fields.parent,
      record.fields.ticket,
      record.fields.sprint,
      'column:' + record.fields.status,
    ];
    const dependencies = replica.pending
      .filter((p) => parents.includes(p.change.edit.id))
      .map((p) => p.change.key);
    try {
      const updated = await local(scope, {
        type: 'edit',
        record,
        dependencies,
      });
      setReplica(updated);
      void sync();
    } catch (e) {
      setError(String(e));
      throw e;
    }
  };
  const records = visibleRecords(replica);
  return (
    <div className="space-y-3">
      <Queue
        replica={replica}
        online={online}
        retry={() => void sync(true)}
        review={(type, key) => {
          void local(scope, { type, key })
            .then((r) => {
              setReplica(r);
              void sync(true);
            })
            .catch((e) => setError(String(e)));
        }}
        resolve={(key, record) => {
          const current = replica.pending.find((p) => p.change.key === key)?.blocked;
          if (current?.status !== 'conflict') return;
          void local(scope, { type: 'resolve', key, record, revision: current.value.revision })
            .then((r) => {
              setReplica(r);
              void sync();
            })
            .catch((e) => setError(String(e)));
        }}
      />
      {error && (
        <p role="alert" className="text-xs">
          {error}
        </p>
      )}
      {online && <Inbox records={records} send={send} />}
      {!!rights.ticket && <Board records={records} level={rights.ticket} save={save} />}
      {!!rights.git && (
        <Repositories
          repositories={repositories}
          localId={localId}
          level={rights.git}
          records={records}
          save={save}
        />
      )}
      {(rights.agent ?? 0) >= 3 && (rights.ticket ?? 0) >= 3 && online && (
        <Mandates records={records} send={send} />
      )}
      {localId && (rights.page ?? 0) >= 3 && (
        <FollowPage key={localId} localId={localId} records={records} save={save} />
      )}
      <Contents send={send} records={records} rights={rights} save={save} />
      {!!rights.chat && (
        <Discussion
          records={records}
          user={connection.user}
          rights={rights}
          send={send}
          save={save}
        />
      )}
      <LocalCopies
        rights={rights}
        localId={localId}
        records={records}
        commit={async (items) => {
          setReplica(await local(scope, { type: 'import', records: items }));
          void sync();
        }}
      />
      {rights.ticket === 4 &&
        online &&
        replica.pending.length === 0 &&
        Object.values(replica.confirmed).some(
          (r) => r.kind === 'ticket' && !r.deleted && r.fields.source
        ) && <BoardLink localId={localId} scope={scope} />}
      {!!rights.task && (
        <details open>
          <summary>Tâches partagées</summary>
          {records
            .filter((r) => r.kind === 'task')
            .map((t) => (
              <div key={t.id} className="block py-1 text-xs">
                <label>
                  <input
                    type="checkbox"
                    checked={t.fields.done === 'yes'}
                    disabled={rights.task! < 3}
                    onChange={(e) =>
                      void save({
                        ...t,
                        fields: { ...t.fields, done: e.target.checked ? 'yes' : 'no' },
                      })
                    }
                  />{' '}
                  {t.fields.title}
                </label>
                <details>
                  <summary>{t.fields.assignee || 'Détails et commentaires'}</summary>
                  {rights.task! >= 3 && (
                    <form
                      key={t.revision}
                      className="flex gap-2"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        await save({
                          ...t,
                          fields: {
                            ...t.fields,
                            ...(Object.fromEntries(new FormData(e.currentTarget)) as Record<
                              string,
                              string
                            >),
                          },
                        });
                      }}
                    >
                      <input
                        name="assignee"
                        className={fieldStyle}
                        defaultValue={t.fields.assignee}
                        placeholder="Responsable"
                      />
                      {!!rights.ticket && (
                        <select name="ticket" className={fieldStyle} defaultValue={t.fields.ticket}>
                          <option value="">Sans ticket</option>
                          {records
                            .filter((r) => r.kind === 'ticket' && r.revision)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.fields.number} · {r.fields.title}
                              </option>
                            ))}
                        </select>
                      )}
                      <button className={action}>Enregistrer</button>
                    </form>
                  )}
                  <p>
                    {
                      records.find((r) => r.kind === 'ticket' && r.id === t.fields.ticket)?.fields
                        .title
                    }
                  </p>
                  <Comments item={t} save={save} records={records} enabled={rights.task! >= 2} />
                </details>
              </div>
            ))}
          {rights.task >= 3 && (
            <form
              className="flex gap-2 mt-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!task.trim()) return;
                await save(createRecord('task', { title: task.trim(), done: 'no' }));
                setTask('');
              }}
            >
              <input
                className={fieldStyle}
                value={task}
                maxLength={500}
                onChange={(e) => setTask(e.target.value)}
                placeholder="Nouvelle tâche"
              />
              <button className={action}>Ajouter</button>
            </form>
          )}
        </details>
      )}
    </div>
  );
}
