import type { SharedRecord } from './Replica';
import type { Send } from './Teams';

interface Page {
  page: { records: SharedRecord[]; reset: boolean; next: string };
  more: boolean;
}
// Resolve by title only within the same module. Never copy a private label, alias or filesystem path.
export function portableText(body: string, kind: string, records: SharedRecord[]) {
  const docs = records.filter(
    (r) => r.kind === kind && !r.deleted && r.fields.internal === undefined
  );
  const hidden = '[lien local retiré]';
  return body
    .replace(/!?\[\[([^\]\r\n]+)\]\]/g, (_, label: string) => {
      const ref = label.split(/[|#]/)[0].trim();
      const matches = docs.filter((r) =>
        ref.startsWith('nooki:') ? r.id === ref.slice(6) : r.fields.title === ref
      );
      return matches.length === 1 ? '[[nooki:' + matches[0].id + ']]' : hidden;
    })
    .replace(/!?\[[^\]\r\n]*\]\((?!https?:\/\/|mailto:|#)[^)\r\n]*\)/gi, hidden)
    .replace(/file:\/\/[^\s<>]+/gi, hidden);
}
export async function collectArchive(send: Send) {
  const records: SharedRecord[] = [];
  let cursor = '';
  for (;;) {
    const { page, more } = await send<Page>({ action: 'changes', cursor });
    if (cursor && page.reset) throw Error('Accès modifiés pendant l’export.');
    records.push(
      ...page.records.filter(
        (r) =>
          !r.deleted &&
          r.fields.internal === undefined &&
          // A ticket generated from a portal request contains a copy of the client's text.
          !(r.kind === 'ticket' && r.fields.request !== undefined) &&
          r.kind !== 'chat' &&
          r.kind !== 'git' &&
          r.fields.module !== 'git' &&
          r.kind !== 'portal' &&
          r.fields.module !== 'portal'
      )
    );
    cursor = page.next;
    if (!more) break;
  }
  const visible = new Set(records.map((r) => r.id));
  const files: { id: string; data: string }[] = [];
  for (const item of records) {
    if (item.fields.body) item.fields.body = portableText(item.fields.body, item.kind, records);
    delete item.fields.author;
    delete item.fields.assignee;
    delete item.fields.source;
    if (item.fields.ticket && !visible.has(item.fields.ticket)) delete item.fields.ticket;
    if (item.fields.request) delete item.fields.request;
    if (item.fields.blockedBy)
      item.fields.blockedBy = item.fields.blockedBy
        .split(',')
        .filter((k) => visible.has(k))
        .join(',');
    if (item.kind === 'file') {
      const { data } = await send<{ data: string }>({ action: 'download', id: item.id });
      files.push({ id: item.id, data });
    }
  }
  const { page } = await send<Page>({ action: 'changes', cursor });
  if (page.reset || page.next !== cursor)
    throw Error('Le projet a changé pendant l’export. Réessayez.');
  return {
    manifest: {
      format: 'nooki-project',
      version: 1,
      encoding: 'base64',
      created: new Date().toISOString(),
    },
    records: records.filter((r) => r.kind !== 'comment' || visible.has(r.fields.parent)),
    files,
  };
}
