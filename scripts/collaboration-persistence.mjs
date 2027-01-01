import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';

// Keep the same authenticated session across an interrupted upload and a second
// restart after publication. Both the HTTPS and Compose pilots use this contract.
export async function exercisePersistence(api, restart) {
  const { project } = await api({
    action: 'create',
    team: 'Studio',
    name: 'Restart',
    rights: { ticket: 4, file: 4 },
  });
  const apply = (id, kind, title) => ({
    action: 'apply',
    project,
    change: { key: randomUUID(), edit: { id, kind, revision: 0, fields: { title } } },
  });
  const ticket = apply('check', 'ticket', 'Keep me');
  const accepted = await api(ticket);
  assert.equal(accepted.status, 'accepted');
  const bytes = Buffer.from('Nooki\0restart\n'.repeat(1024));
  const id = createHash('sha256').update(bytes).digest('hex');
  const data = bytes.toString('base64');
  const first = {
    project,
    action: 'upload',
    id,
    size: data.length,
    offset: 0,
    chunk: data.slice(0, 4096),
  };
  assert.equal((await api(first)).offset, 4096);
  await restart();
  assert.deepEqual(await api(ticket), accepted);
  const changes = () => api({ action: 'changes', project });
  const partial = await changes();
  assert.deepEqual(partial.page.records, [accepted.value]);
  const { offset } = await api(first);
  assert.equal(offset, 4096);
  assert.equal((await api({ ...first, offset, chunk: data.slice(offset) })).offset, data.length);
  const file = await api(apply(id, 'file', 'fixture.bin'));
  assert.equal(file.status, 'accepted');
  assert.equal(file.value.fields.hash, id);
  const published = await changes();
  assert.deepEqual(published.page.records, [accepted.value, file.value]);
  await restart();
  assert.deepEqual((await changes()).page, published.page);
  const download = await api({ action: 'download', project, id });
  assert.deepEqual(Buffer.from(download.data, 'base64'), bytes);
  console.log(
    'Persistence passed: session, ticket replay, interrupted upload and exact bytes after two restarts.'
  );
}
