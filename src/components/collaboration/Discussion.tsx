import { useState, useEffect } from 'react';
import { action, primary } from '@/components/forge/ConnectAccount';
import { createRecord, fieldStyle, type Save } from './SharedWork';
import type { SharedRecord } from './Replica';
import type { Rights, Send } from './Teams';

interface Person {
  id: string;
  name: string;
  status: string;
}
const statuses: Record<string, string> = {
  available: 'Disponible',
  away: 'Absent',
  busy: 'Occupé',
  invisible: 'Invisible',
  offline: 'Hors ligne',
};
export function Inbox({ records, send }: { records: SharedRecord[]; send: Send }) {
  type Notices = { ids: string[]; muted: boolean };
  const [state, setState] = useState<Notices>({ ids: [], muted: false });
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const fetchNotices = () =>
      void send<Notices>({ action: 'inbox' })
        .then((data) => {
          if (active) setState(data);
        })
        .catch(() => {
          if (active) setState({ ids: [], muted: false });
        });
    fetchNotices();
    const timer = setInterval(fetchNotices, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [send]);
  const change = (data: object) =>
    void send<Notices>({ action: 'inbox', ...data })
      .then((next) => {
        setState(next);
        setError('');
      })
      .catch((e) => setError(String(e)));
  const items = records.filter((r) => state.ids.includes(r.id));
  return (
    <details className="text-xs space-y-2">
      <summary>
        Notifications · {state.muted ? 'En sourdine' : items.length + ' non lue(s)'}
      </summary>
      {items.map((r) => (
        <p key={r.id}>{r.fields.title}</p>
      ))}
      {!!items.length && (
        <button className={action} onClick={() => change({ read: items.map((r) => r.id) })}>
          Marquer ces notifications comme lues
        </button>
      )}
      <button className={action} onClick={() => change({ mute: !state.muted })}>
        {state.muted ? 'Réactiver les mentions et messages privés' : 'Mettre ce projet en sourdine'}
      </button>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
export function Discussion({
  records,
  user,
  rights,
  send,
  save,
}: {
  records: SharedRecord[];
  user: string;
  rights: Rights;
  send: Send;
  save: Save;
}) {
  const [people, setPeople] = useState<Person[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [channel, setChannel] = useState('général');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState('invisible');
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState('');
  const files = rights.file
    ? records.filter((r) => r.kind === 'file' && r.revision > 0 && !r.fields.internal)
    : [];
  const [quiet, setQuiet] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void send<{ rooms: string[] }>({ action: 'inbox' })
      .then((data) => {
        if (active) setQuiet(data.rooms ?? []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [send]);
  useEffect(() => {
    let active = true;
    const run = () =>
      void send<Person[]>({ action: 'presence', status })
        .then((list) => {
          if (active) setPeople(list);
        })
        .catch(() => {
          if (active) setPeople([]);
        });
    run();
    const timer = setInterval(run, 20000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [send, status]);
  const audience = selected.length ? [...selected, user].sort().join(',') : '';
  const chat = records.filter((r) => r.kind === 'chat');
  const rooms = [
    ...new Set([
      'général',
      ...chat.filter((r) => !r.fields.recipients).map((r) => r.fields.channel),
    ]),
  ];
  const visible = chat
    .filter(
      (m) => (m.fields.recipients ?? '') === audience && (audience || m.fields.channel === channel)
    )
    .sort((a, b) => (a.fields.sent ?? 'z').localeCompare(b.fields.sent ?? 'z'));
  return (
    <details className="space-y-2">
      <summary>Discussions</summary>
      <div className="grid grid-cols-[170px_1fr] gap-3">
        <div className="text-xs space-y-2">
          <select
            aria-label="Ma présence"
            className={fieldStyle}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            {Object.entries(statuses)
              .filter(([id]) => id !== 'offline')
              .map(([id, title]) => (
                <option value={id} key={id}>
                  {title}
                </option>
              ))}
          </select>
          <p>Salons du projet</p>
          {rooms.map((room) => (
            <button
              key={room}
              className={action}
              onClick={() => {
                setChannel(room);
                setSelected([]);
              }}
            >
              #{room}
            </button>
          ))}
          {(rights.chat ?? 0) >= 4 && (
            <input
              aria-label="Salon"
              className={fieldStyle}
              value={channel}
              onChange={(e) => {
                setChannel(e.target.value);
                setSelected([]);
              }}
            />
          )}
          {!audience && rooms.includes(channel) && (
            <button
              className={action}
              onClick={() =>
                void send<{ rooms: string[] }>({
                  action: 'inbox',
                  room: channel,
                  mute: !quiet.includes(channel),
                })
                  .then((data) => {
                    setQuiet(data.rooms);
                    setError('');
                  })
                  .catch((e) => setError(String(e)))
              }
            >
              {quiet.includes(channel) ? 'Réactiver ce salon' : 'Couper les mentions de ce salon'}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
          <p>Destinataires privés</p>
          {people
            .filter((p) => p.id !== user)
            .map((p) => (
              <label key={p.id} className="block">
                <input
                  type="checkbox"
                  checked={selected.includes(p.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, p.id] : selected.filter((id) => id !== p.id)
                    )
                  }
                />{' '}
                {p.name} · {statuses[p.status]}
              </label>
            ))}
        </div>
        <div className="space-y-2 min-w-0">
          <b>
            {audience
              ? 'Privé · ' +
                selected
                  .map((id) => people.find((p) => p.id === id)?.name ?? 'Indisponible')
                  .join(', ')
              : '#' + channel}
          </b>
          <div className="max-h-60 overflow-y-auto space-y-2">
            {visible.map((m) => (
              <article
                key={m.id}
                className="rounded-lg p-2 text-xs bg-[var(--bg-elevated)] break-words"
              >
                <span className="text-[var(--text-muted)]">
                  {people.find((p) => p.id === m.fields.author)?.name ??
                    m.fields.author ??
                    'En attente'}{' '}
                  · {m.fields.sent ? new Date(m.fields.sent).toLocaleString() : 'Local'}
                </span>
                <p>{m.fields.title}</p>
                {files
                  .filter((f) => f.id === m.fields.attachment)
                  .map((f) => (
                    <p key={f.id}>Fichiers · {f.fields.title}</p>
                  ))}
                {((rights.ticket ?? 0) >= 3 || (rights.task ?? 0) >= 3) && (
                  <button className={action} onClick={() => setDraft(m.fields.title)}>
                    Préparer une copie
                  </button>
                )}
              </article>
            ))}
          </div>
          {draft && (
            <div>
              <label>
                Texte à publier à tous les lecteurs du module choisi
                <input
                  className={fieldStyle}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              </label>
              {(rights.ticket ?? 0) >= 3 && (
                <button
                  className={action}
                  onClick={() =>
                    void save(createRecord('ticket', { title: draft, status: 'backlog' })).then(
                      () => setDraft('')
                    )
                  }
                >
                  Publier le ticket
                </button>
              )}
              {(rights.task ?? 0) >= 3 && (
                <button
                  className={action}
                  onClick={() =>
                    void save(createRecord('task', { title: draft, done: 'no' })).then(() =>
                      setDraft('')
                    )
                  }
                >
                  Publier la tâche
                </button>
              )}
              <button className={action} onClick={() => setDraft('')}>
                Annuler
              </button>
            </div>
          )}
          {(rights.chat ?? 0) >= 2 && (
            <form
              className="flex items-center gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!body.trim() || (!audience && !channel.trim())) return;
                await save(
                  createRecord('chat', {
                    title: body.trim(),
                    channel: audience ? '' : channel.trim(),
                    recipients: audience,
                    ...(files.some((f) => f.id === file) && (rights.chat ?? 0) >= 3
                      ? { attachment: file }
                      : {}),
                  })
                );
                setBody('');
                setFile('');
              }}
            >
              <input
                className={fieldStyle}
                placeholder="Message · @nom"
                maxLength={500}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
              {(rights.chat ?? 0) >= 3 && !!files.length && (
                <select
                  className={fieldStyle}
                  value={file}
                  aria-label="Joindre un fichier déjà partagé"
                  onChange={(e) => setFile(e.target.value)}
                >
                  <option value="">Sans fichier</option>
                  {files.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.fields.title}
                    </option>
                  ))}
                </select>
              )}
              <button
                className={primary}
                disabled={selected.some((id) => !people.some((p) => p.id === id))}
              >
                Envoyer
              </button>
            </form>
          )}
        </div>
      </div>
    </details>
  );
}
