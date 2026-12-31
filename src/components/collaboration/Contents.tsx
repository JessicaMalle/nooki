import { useState } from 'react';
import { collectArchive } from './archive';
import { action, primary } from '@/components/forge/ConnectAccount';
import type { SharedRecord } from './Replica';
import type { Rights, Send } from './Teams';
import { Comments, createRecord, fieldStyle, type Save } from './SharedWork';

export function download(name: string, data: Blob) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(data);
  link.download = name.replace(/[\\/]/g, '-');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export async function upload(
  file: File,
  send: Send,
  save: Save,
  progress: (percent: number) => void
) {
  if (!file.size || file.size > 9000000)
    throw Error('Choisis un fichier non vide de 9 Mo maximum.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hash = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  const id = hash;
  let text = '';
  for (let i = 0; i < bytes.length; i += 16384)
    text += String.fromCharCode(...bytes.slice(i, i + 16384));
  const data = btoa(text);
  let offset = 0;
  while (offset < data.length) {
    const reply = await send<{ offset: number }>({
      action: 'upload',
      id,
      offset,
      size: data.length,
      chunk: data.slice(offset, offset + 131072),
    });
    if (reply.offset <= offset || reply.offset > data.length)
      throw Error('Position de reprise incorrecte');
    offset = reply.offset;
    progress(Math.floor((100 * offset) / data.length));
  }
  await save({ ...createRecord('file', { title: file.name, hash, size: String(file.size) }), id });
}

export function Contents({
  records,
  rights,
  send,
  save,
}: {
  records: SharedRecord[];
  rights: Rights;
  send: Send;
  save: Save;
}) {
  const [draft, setDraft] = useState<SharedRecord | null>(null);
  const [history, setHistory] = useState<SharedRecord[]>([]);
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState(false);
  const docs = records.filter(
    (r) =>
      (r.kind === 'page' || r.kind === 'note') &&
      [r.fields.title, r.fields.body].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  );
  const current = draft && rights[draft.kind as keyof Rights] ? draft : null;
  const open = (record: SharedRecord) => {
    setDraft(record);
    setHistory([]);
  };
  return (
    <section className="space-y-2">
      {status && <p role="status">{status}</p>}
      {!!(rights.page || rights.note) && (
        <details open>
          <summary>Documents et carnets partagés</summary>
          <input
            placeholder="Rechercher dans les pages et notes visibles"
            className={fieldStyle}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="grid grid-cols-[180px_1fr] gap-3 my-2">
            <div className="space-y-1">
              {(['page', 'note'] as const).map((kind) => (
                <div key={kind}>
                  {(rights[kind] ?? 0) >= 3 && (
                    <button
                      className={action}
                      onClick={() => open(createRecord(kind, { title: '', body: '' }))}
                    >
                      + {kind === 'note' ? 'Note' : 'Page'}
                    </button>
                  )}
                  {docs
                    .filter((r) => r.kind === kind)
                    .map((r) => (
                      <button
                        key={r.id}
                        className="block p-1 truncate w-full text-left text-xs"
                        onClick={() => open(r)}
                      >
                        {r.fields.title}
                      </button>
                    ))}
                </div>
              ))}
            </div>
            {current && (
              <div className="min-w-0 space-y-2">
                <fieldset
                  className="space-y-2"
                  disabled={(rights[current.kind as keyof Rights] ?? 0) < 3}
                >
                  <input
                    aria-label="Titre"
                    className={fieldStyle}
                    value={current.fields.title}
                    onChange={(e) =>
                      open({ ...current, fields: { ...current.fields, title: e.target.value } })
                    }
                  />
                  <textarea
                    aria-label="Markdown"
                    className={fieldStyle + ' font-mono'}
                    rows={8}
                    value={current.fields.body ?? ''}
                    onChange={(e) =>
                      open({ ...current, fields: { ...current.fields, body: e.target.value } })
                    }
                  />
                  <button
                    disabled={!current.fields.title.trim()}
                    className={primary}
                    onClick={() =>
                      void save(current)
                        .then(() => setDraft(null))
                        .catch((e) => setStatus(String(e)))
                    }
                  >
                    Enregistrer
                  </button>
                </fieldset>
                {records
                  .filter(
                    (r) =>
                      r.kind === current.kind &&
                      !r.fields.internal &&
                      current.fields.body?.includes('[[nooki:' + r.id + ']]')
                  )
                  .map((r) => (
                    <button key={r.id} className={action} onClick={() => open(r)}>
                      Ouvrir · {r.fields.title}
                    </button>
                  ))}
                <button
                  className={action}
                  onClick={() =>
                    download(
                      current.fields.title + '.md',
                      new Blob([current.fields.body ?? ''], { type: 'text/markdown' })
                    )
                  }
                >
                  Exporter Markdown
                </button>
                {!!current.revision && (
                  <button
                    className={action}
                    onClick={() =>
                      void send<SharedRecord[]>({ action: 'history', id: current.id })
                        .then(setHistory)
                        .catch((e) => setStatus(String(e)))
                    }
                  >
                    Historique
                  </button>
                )}
                {history
                  .filter((v) => v.id === current.id)
                  .map((v) => (
                    <button
                      key={v.revision}
                      className={action}
                      onClick={() => open({ ...current, fields: v.fields })}
                    >
                      Reprendre v{v.revision}
                    </button>
                  ))}
                {!!current.revision && (
                  <Comments
                    item={current}
                    records={records}
                    enabled={(rights[current.kind as keyof Rights] ?? 0) >= 2}
                    save={save}
                  />
                )}
              </div>
            )}
          </div>
        </details>
      )}
      {!!rights.file && (
        <details>
          <summary>Fichiers partagés</summary>
          {rights.file >= 3 && (
            <label className="block text-xs py-2">
              Ajouter ou reprendre le même fichier · 9 Mo max.
              <input
                type="file"
                disabled={progress !== null}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setStatus('');
                  setProgress(0);
                  void upload(file, send, save, setProgress)
                    .catch((e) => setStatus(String(e)))
                    .finally(() => setProgress(null));
                }}
              />
            </label>
          )}
          {progress !== null && <progress max={100} value={progress} />}
          {records
            .filter((r) => r.kind === 'file')
            .map((r) => (
              <button
                className={action}
                key={r.id}
                onClick={() =>
                  void send<{ data: string }>({ action: 'download', id: r.id })
                    .then(({ data }) => {
                      download(
                        r.fields.title,
                        new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))])
                      );
                    })
                    .catch((e) => setStatus(String(e)))
                }
              >
                {r.fields.title} ↓
              </button>
            ))}
        </details>
      )}
      <button
        className={action}
        disabled={exporting}
        onClick={() => {
          setExporting(true);
          setStatus('');
          void collectArchive(send)
            .then((archive) =>
              download(
                'projet.json',
                new Blob([JSON.stringify(archive, null, 2)], { type: 'application/json' })
              )
            )
            .catch((e) => setStatus(String(e)))
            .finally(() => setExporting(false));
        }}
      >
        Exporter les données confirmées avec fichiers (hors messagerie et portail)
      </button>
    </section>
  );
}
