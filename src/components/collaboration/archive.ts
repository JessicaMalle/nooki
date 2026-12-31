import type { SharedRecord } from './Replica';
import type { Send } from './Teams';

interface Page {
  page: { records: SharedRecord[]; reset: boolean; next: string };
  more: boolean;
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
          !r.fields.internal &&
          r.kind !== 'chat' &&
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
