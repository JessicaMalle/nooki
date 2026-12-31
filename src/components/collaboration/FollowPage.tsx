import { useEffect, useRef, useState } from 'react';
import { action, primary } from '@/components/forge/ConnectAccount';
import { api } from '@/lib/tauri';
import type { SharedRecord } from './Replica';
import { createRecord, fieldStyle, type Save } from './SharedWork';
import { portableText } from './archive';

interface Follow {
  path: string;
  id: string;
  previous: string;
}
export function nextBody(
  previous: string,
  latest: SharedRecord | undefined,
  observed: string,
  candidate?: string
) {
  if (!latest || latest.deleted || latest.kind !== 'page' || latest.fields.body !== previous)
    throw Error('La page partagée a changé. Suivi arrêté pour préserver les deux versions.');
  if (previous === observed) return {};
  if (!observed.trim() || observed !== candidate) return { candidate: observed };
  return { edit: { ...latest, fields: { ...latest.fields, body: observed } } };
}

export function FollowPage({
  localId,
  records,
  save,
}: {
  localId: string;
  records: SharedRecord[];
  save: Save;
}) {
  const [path, setPath] = useState('');
  const [preview, setPreview] = useState<SharedRecord | null>(null);
  const [follow, setFollow] = useState<Follow | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef({ records, save });
  useEffect(() => {
    latest.current = { records, save };
  }, [records, save]);
  useEffect(() => {
    if (!follow) return;
    let active = true;
    let candidate: string | undefined;
    let running = false;
    async function check(source: Follow) {
      if (running) return;
      running = true;
      try {
        const { body } = await api.readPage(localId, source.path);
        if (!active) return;
        const current = latest.current;
        const page = current.records.find((r) => r.id === source.id);
        const next = nextBody(
          source.previous,
          page,
          portableText(body, 'page', current.records),
          candidate
        );
        candidate = next.candidate;
        if (next.edit) {
          await current.save(next.edit);
          if (active) setFollow({ ...source, previous: next.edit.fields.body });
        }
      } catch (e) {
        if (active) {
          setFollow(null);
          setError(String(e));
        }
      } finally {
        running = false;
      }
    }
    const timer = setInterval(() => void check(follow), 2000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [localId, follow]);
  async function start() {
    setError('');
    setBusy(true);
    try {
      if (preview) {
        await save(preview);
        setFollow({ path, id: preview.id, previous: preview.fields.body });
        setPreview(null);
      } else {
        const { body } = await api.readPage(localId, path);
        if (!body.trim()) throw Error('Document vide.');
        setPreview(
          createRecord('page', {
            title: path.split(/[\\/]/).pop() || 'Page',
            body: portableText(body, 'page', records),
          })
        );
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 text-xs">
      {error && <p role="alert">{error}</p>}
      {follow ? (
        <p>
          Publication automatique de {follow.path} tant que ce projet reste ouvert.{' '}
          <button className={action} onClick={() => setFollow(null)}>
            Arrêter le suivi
          </button>
        </p>
      ) : (
        <details>
          <summary>Suivre un fichier Markdown du projet local</summary>
          <p>
            Les prochaines modifications du texte seront publiées automatiquement dans une nouvelle
            page visible par les lecteurs du module. Le fichier local reste intact. Le suivi
            s’arrête en quittant ce projet.
          </p>
          <input
            aria-label="Chemin dans le projet local"
            disabled={busy}
            className={fieldStyle}
            value={path}
            placeholder="docs/guide.md"
            onChange={(e) => {
              setPath(e.target.value);
              setPreview(null);
            }}
          />
          {preview && (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap">{preview.fields.body}</pre>
          )}
          <button disabled={busy || !path.trim()} className={primary} onClick={() => void start()}>
            {preview ? 'Publier et suivre les éditions du fichier' : 'Examiner le texte à partager'}
          </button>
        </details>
      )}
    </div>
  );
}
