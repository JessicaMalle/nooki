import { action } from '@/components/forge/ConnectAccount';
import { createRecord, fieldStyle, type Save } from './SharedWork';
import type { SharedRecord } from './Replica';

const defaults = { backlog: 'Backlog', todo: 'À faire', doing: 'En cours', done: 'Terminé' };
export function workflow(records: SharedRecord[]) {
  const columns: Record<string, string> = { ...defaults };
  const limits: Record<string, number> = { doing: 3 };
  const sprints = records.filter((r) => r.kind === 'sprint');
  const labels = new Map<string, string>();
  for (const item of records) {
    if (item.kind === 'column') {
      const id = item.id.slice(7);
      columns[id] = item.fields.title;
      limits[id] = Number(item.fields.limit);
    }
    if (item.kind === 'ticket' && item.fields.sprint)
      labels.set(item.fields.sprint, item.fields.sprint);
  }
  for (const s of sprints)
    labels.set(
      s.id,
      s.fields.title +
        (s.fields.state === 'closed'
          ? ' · clos'
          : s.fields.state === 'active'
            ? ' · actif'
            : ' · prévu')
    );
  return { columns, limits, sprints, labels };
}
export function Planning({ records, save }: { records: SharedRecord[]; save: Save }) {
  const { columns, limits, sprints } = workflow(records);
  const add = async (kind: 'column' | 'sprint', form: HTMLFormElement) => {
    const title = String(new FormData(form).get('title')).trim();
    if (!title) return;
    const item = createRecord(
      kind,
      kind === 'column' ? { title, limit: '0' } : { title, state: 'planned' }
    );
    await save({ ...item, id: kind + ':' + item.id });
    form.reset();
  };
  return (
    <details className="text-xs space-y-2">
      <summary>Colonnes, limites et sprints</summary>
      <p>La limite porte sur tous les sprints. Zéro autorise un nombre illimité de tickets.</p>
      {Object.entries(columns).map(([key, title]) => {
        const id = 'column:' + key;
        const current = records.find((r) => r.id === id);
        return (
          <form
            key={id + (current?.revision ?? 0)}
            className="flex items-center gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const item = current ?? { ...createRecord('column', {}), id };
              await save({
                ...item,
                fields: {
                  ...item.fields,
                  title: String(data.get('title')).trim(),
                  limit: String(data.get('limit')),
                },
              });
            }}
          >
            <input
              className={fieldStyle}
              aria-label={'Colonne ' + title}
              name="title"
              defaultValue={title}
              required
              maxLength={70}
            />
            <input
              className={fieldStyle + ' max-w-24'}
              aria-label={'Limite ' + title}
              name="limit"
              type="number"
              min={0}
              max={10000}
              required
              readOnly={key === 'backlog'}
              defaultValue={limits[key] || 0}
            />
            <button className={action}>Appliquer</button>
            {current && !(key in defaults) && (
              <button
                type="button"
                className={action}
                disabled={records.some((r) => r.kind === 'ticket' && r.fields.status === key)}
                onClick={() => void save({ ...current, deleted: true })}
              >
                Retirer
              </button>
            )}
          </form>
        );
      })}
      {(['column', 'sprint'] as const).map((kind) => (
        <form
          key={kind}
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add(kind, e.currentTarget);
          }}
        >
          <input
            className={fieldStyle}
            name="title"
            required
            maxLength={70}
            placeholder={kind === 'column' ? 'Nouvelle colonne' : 'Nouveau sprint'}
          />
          <button className={action}>Ajouter</button>
        </form>
      ))}
      {sprints.map((s) => (
        <p key={s.id}>
          {labelsFor(s.fields.state)} · {s.fields.title}{' '}
          {s.fields.state !== 'closed' && (
            <button
              className={action}
              onClick={() =>
                void save({
                  ...s,
                  fields: { ...s.fields, state: s.fields.state === 'active' ? 'closed' : 'active' },
                })
              }
            >
              {s.fields.state === 'active' ? 'Clôturer' : 'Démarrer'}
            </button>
          )}
        </p>
      ))}
    </details>
  );
}
function labelsFor(state: string) {
  return state === 'closed' ? 'Clos' : state === 'active' ? 'Actif' : 'Prévu';
}
