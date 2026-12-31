import { collectArchive } from '../src/components/collaboration/archive.ts';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';

// Directory belongs to the calling integration test and is removed by its finally block.
export async function archivePilot(api, file, directory, source) {
  const rights = { ticket: 4, task: 4, page: 4, file: 4, portal: 4 };
  const { project } = await api({
    action: 'create',
    team: 'Archive team',
    name: 'Portable',
    rights,
  });
  const send = (data) => api({ ...data, project });
  const add = async (kind, id, fields) => {
    const result = await send({
      action: 'apply',
      change: { key: id, edit: { kind, id, revision: 0, fields } },
    });
    assert.equal(result.status, 'accepted');
  };
  await add('ticket', 't', { title: 'Shared', source: 'private-id' });
  await add('ticket', 'hidden', { title: 'private-internal', internal: 'yes' });
  await add('portal', 'request', { title: 'private-request', type: 'request' });
  await add('task', 'task', { title: 'Read', ticket: 't', assignee: 'private-person' });
  await add('comment', 'comment', { title: 'Feedback', module: 'ticket', parent: 't' });
  await add('page', 'doc', { title: 'Manual', body: 'Intro' });
  await add('page', 'other', { title: 'Reference', body: '[[Manual]] [[private-note]]' });
  const data = Buffer.from('attachment').toString('base64');
  const hash = createHash('sha256').update('attachment').digest('hex');
  await send({ action: 'upload', id: hash, offset: 0, size: data.length, chunk: data });
  await add('file', hash, { title: 'guide.txt' });
  const archive = await collectArchive(send);
  const serialized = JSON.stringify(archive);
  assert.equal(archive.records.length, 6);
  assert.ok(!serialized.includes('private-'));
  const archiveFile = path.join(directory, 'portable.json');
  await writeFile(archiveFile, serialized);
  const env = { ...source, NOOKI_DATA: path.join(directory, 'clean-instance') };
  const command = (args) =>
    execFileSync(file, args, { env, windowsHide: true, encoding: 'utf8', timeout: 15000 }).trim();
  const imported = JSON.parse(command(['import', archiveFile, 'Reimport']));
  assert.notEqual(imported.project, project);
  assert.equal(imported.imported, 6);
  const owner = command(['owner']);
  const target = spawn(file, [], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const [chunk] = await Promise.race([
      once(target.stdout, 'data'),
      once(target, 'exit').then(() => {
        throw Error('Fresh instance failed');
      }),
    ]);
    const url = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(url);
    const read = async (action, extra = {}) => {
      const response = await fetch(url + '/api/v1/actions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
        body: JSON.stringify({ protocol: 1, project: imported.project, action, ...extra }),
      });
      assert.equal(response.status, 200);
      return response.json();
    };
    const policy = await read('policy');
    assert.deepEqual(policy.members, []);
    const rows = (await read('changes')).page.records;
    assert.equal(rows.length, 6);
    const fields = (id) => rows.find((r) => r.id === id).fields;
    assert.equal(fields('comment').parent, 't');
    assert.equal(fields('task').ticket, 't');
    assert.match(fields('other').body, /\[\[nooki:doc\]\]/);
    assert.equal((await read('download', { id: hash })).data, data);
    console.log(
      'Archive passed: Desktop export, fresh server, filtered content, links and attachment.'
    );
  } finally {
    if (target.exitCode === null && !target.signalCode) {
      const closed = once(target, 'exit');
      target.kill();
      await closed;
    }
  }
}
