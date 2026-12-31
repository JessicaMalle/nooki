import { useState } from 'react';
import { action, primary } from '@/components/forge/ConnectAccount';
import { api } from '@/lib/tauri';
import type { Ticket, TodoItem, GrimoireCard, NoteIndexItem } from '@/types';
import type { Rights } from './Teams';
import type { SharedRecord } from './Replica';
import { createRecord, fieldStyle } from './SharedWork';
import { portableText } from './archive';

export function prepareTickets(tickets: Ticket[], comments: string[], known: SharedRecord[]) {
  const keys = new Map(
    known.filter((r) => r.kind === 'ticket' && r.fields.source).map((r) => [r.fields.source, r.id])
  );
  const fresh = tickets.filter((t) => !keys.has(t.id));
  for (const t of fresh) keys.set(t.id, crypto.randomUUID());
  return fresh.flatMap((t) => {
    const id = keys.get(t.id)!;
    const links = t.blockedBy.map((k) => keys.get(k)).filter(Boolean);
    const ticket = {
      ...createRecord('ticket', {
        title: t.title,
        description: t.description,
        source: t.id,
        status: 'backlog',
        blockedBy: links.join(','),
      }),
      id,
    };
    return [
      ticket,
      ...t.comments
        .filter((c) => comments.includes(c.id))
        .map((c) => createRecord('comment', { title: c.body, module: 'ticket', parent: id })),
    ];
  });
}
function toggle(values: string[], id: string) {
  return values.includes(id) ? values.filter((k) => k !== id) : [...values, id];
}
export function LocalCopies({
  localId,
  records,
  rights,
  commit,
}: {
  localId: string;
  records: SharedRecord[];
  rights: Rights;
  commit: (data: SharedRecord[]) => Promise<void>;
}) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ids, setIds] = useState<string[]>([]);
  const [comments, setComments] = useState<string[]>([]);
  const [tasks, setTasks] = useState<TodoItem[]>([]);
  const [books, setBooks] = useState<GrimoireCard[]>([]);
  const [book, setBook] = useState('');
  const [notes, setNotes] = useState<NoteIndexItem[]>([]);
  const [note, setNote] = useState<SharedRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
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
  const cancel = () => {
    setTickets([]);
    setIds([]);
    setComments([]);
    setTasks([]);
    setBooks([]);
    setBook('');
    setNotes([]);
    setNote(null);
    setMessage('');
  };
  const copy = async (items: SharedRecord[]) => {
    if (!items.length) throw Error('Aucun nouvel élément.');
    await commit(items);
    cancel();
    setMessage('Copie enregistrée dans la file de synchronisation.');
  };
  if ((rights.ticket ?? 0) < 4 && (rights.task ?? 0) < 3 && (rights.note ?? 0) < 3) return null;
  return (
    <details className="text-xs space-y-2">
      <summary>Copier des données locales dans le projet partagé</summary>
      <p>
        Les originaux restent indépendants. Vérifie le contenu avant publication, y compris les
        liens et les mentions. Chaque copie sera visible par tous les lecteurs du module.
      </p>
      <fieldset disabled={busy} className="min-w-0 space-y-2">
        {(rights.ticket ?? 0) >= 4 && (
          <>
            <button
              className={action}
              onClick={() =>
                void run(async () => {
                  cancel();
                  setTickets((await api.ticketsGetBoard(localId)).tickets);
                })
              }
            >
              Examiner le tableau local
            </button>
            {tickets.map((t) => (
              <div key={t.id} className="p-2 rounded bg-[var(--bg-elevated)]">
                <label>
                  <input
                    type="checkbox"
                    disabled={records.some((r) => r.fields.source === t.id)}
                    checked={ids.includes(t.id)}
                    onChange={() => setIds(toggle(ids, t.id))}
                  />{' '}
                  {t.id} · {t.title}
                </label>
                {ids.includes(t.id) && (
                  <>
                    <pre className="whitespace-pre-wrap">{t.description}</pre>
                    <p>
                      Dépendances sélectionnées ·{' '}
                      {t.blockedBy
                        .filter(
                          (id) => ids.includes(id) || records.some((r) => r.fields.source === id)
                        )
                        .join(', ') || 'aucune'}
                    </p>
                    {t.comments.map((c) => (
                      <label key={c.id} className="block whitespace-pre-wrap">
                        <input
                          type="checkbox"
                          checked={comments.includes(c.id)}
                          onChange={() => setComments(toggle(comments, c.id))}
                        />{' '}
                        Copier le commentaire · {c.body}
                      </label>
                    ))}
                  </>
                )}
              </div>
            ))}
            {!!ids.length && (
              <button
                className={primary}
                onClick={() =>
                  void run(() =>
                    copy(
                      prepareTickets(
                        tickets.filter((t) => ids.includes(t.id)),
                        comments,
                        records
                      )
                    )
                  )
                }
              >
                Copier la sélection dans le backlog
              </button>
            )}
          </>
        )}
        {(rights.task ?? 0) >= 3 && (
          <>
            <button
              className={action}
              onClick={() =>
                void run(async () => {
                  cancel();
                  setTasks(await api.listSpaceTasks(localId));
                })
              }
            >
              Examiner les tâches locales
            </button>
            {tasks.map((t) => (
              <p key={t.id}>
                {t.completed ? '✓' : '○'} {t.text}{' '}
                <button
                  className={action}
                  onClick={() =>
                    void run(() =>
                      copy([
                        createRecord('task', { title: t.text, done: t.completed ? 'yes' : 'no' }),
                      ])
                    )
                  }
                >
                  Copier le texte et l’état
                </button>
              </p>
            ))}
          </>
        )}
        {(rights.note ?? 0) >= 3 && (
          <>
            <button
              className={action}
              onClick={() =>
                void run(async () => {
                  cancel();
                  setBooks(await api.listGrimoireCards());
                })
              }
            >
              Examiner une note privée
            </button>
            {!!books.length && (
              <select
                className={fieldStyle}
                value={book}
                onChange={(e) => {
                  const id = e.target.value;
                  setBook(id);
                  setNotes([]);
                  setNote(null);
                  if (id) void run(async () => setNotes(await api.indexGrimoireNotes(id)));
                }}
              >
                <option value="">Carnet personnel</option>
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.displayName}
                  </option>
                ))}
              </select>
            )}
            {notes.map((n) => (
              <button
                key={n.path}
                className={action}
                onClick={() =>
                  void run(async () => {
                    setNote(null);
                    const body = await api.readNoteFile(book, n.path);
                    setNote(
                      createRecord('note', {
                        title: n.title,
                        body: portableText(body, 'note', records),
                      })
                    );
                  })
                }
              >
                {n.title}
              </button>
            ))}
            {note && (
              <>
                <p>
                  Les liens locaux non résolus ont été retirés. Vérifiez le texte avant de partager
                  cette copie.
                </p>
                <input
                  className={fieldStyle}
                  value={note.fields.title}
                  onChange={(e) =>
                    setNote({ ...note, fields: { ...note.fields, title: e.target.value } })
                  }
                />
                <textarea
                  className={fieldStyle}
                  rows={10}
                  value={note.fields.body}
                  onChange={(e) =>
                    setNote({ ...note, fields: { ...note.fields, body: e.target.value } })
                  }
                />
                <button className={primary} onClick={() => void run(() => copy([note]))}>
                  Copier le titre et ce texte
                </button>
              </>
            )}
          </>
        )}
        <button className={action} onClick={cancel}>
          Annuler
        </button>
      </fieldset>
      {message && <p role="status">{message}</p>}
    </details>
  );
}
