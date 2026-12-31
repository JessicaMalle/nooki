// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import type { Ticket } from '@/types';
import { prepareTickets } from './LocalCopies';
import { collectArchive, portableText } from './archive';
import { createRecord } from './SharedWork';
import { nextBody } from './FollowPage';

it('waits for a stable external file, queues it once and stops on a divergent remote edit', () => {
  const page = createRecord('page', { title: 'Guide', body: 'one' });
  expect(nextBody('one', page, '')).not.toHaveProperty('edit');
  const first = nextBody('one', page, 'two');
  expect(first.edit).toBeUndefined();
  const stable = nextBody('one', page, 'two', first.candidate);
  expect(stable.edit?.fields.body).toBe('two');
  expect(nextBody('two', stable.edit, 'two').edit).toBeUndefined();
  expect(() => nextBody('one', stable.edit, 'three')).toThrow();
  expect(() => nextBody('two', undefined, 'three')).toThrow();
});

it('copies only selected comments and rewrites authorized dependencies', () => {
  const ticket = {
    id: 'a',
    title: 'Title',
    description: 'Text',
    blockedBy: ['b', 'private'],
    comments: [
      { id: 'one', body: 'chosen' },
      { id: 'two', body: 'secret' },
    ],
  } as Ticket;
  const items = prepareTickets(
    [ticket, { ...ticket, id: 'b', blockedBy: [], comments: [] }],
    ['one'],
    []
  );
  expect(items).toHaveLength(3);
  expect(items[0].fields.blockedBy).toBe(items[2].id);
  expect(items[1].fields.parent).toBe(items[0].id);
  expect(JSON.stringify(items)).not.toMatch(/secret|private/);
  expect(prepareTickets([ticket], [], items)).toEqual([]);
});
it('resolves accessible links without copying aliases, local paths or ambiguous titles', () => {
  const note = createRecord('note', { title: 'Guide' });
  const text = portableText(
    '[[Guide|private]] [[private]] ![private](../private.png) [private](file:///private) [site](https://example.org)',
    'note',
    [note]
  );
  expect(text).toContain('[[nooki:' + note.id + ']]');
  expect(text).toContain('https://example.org');
  expect(text).not.toContain('private');
  expect(portableText('[[Guide]]', 'note', [note, note])).not.toContain('Guide');
  expect(portableText(text, 'note', [note])).toBe(text);
});
it('exports confirmed authorized data and cancels on policy changes', async () => {
  const records = [
    createRecord('ticket', { title: 'Item' }),
    {
      ...createRecord('ticket', { title: 'private request', request: 'private' }),
      id: 'portal-ticket',
    },
    createRecord('comment', { title: 'private reply', module: 'ticket', parent: 'portal-ticket' }),
    createRecord('ticket', { title: 'private internal', internal: '' }),
    createRecord('file', { title: 'File' }),
    createRecord('chat', { title: 'private' }),
    createRecord('task', { title: 'Task', ticket: 'private' }),
  ];
  const send = vi
    .fn()
    .mockResolvedValueOnce({ page: { records, next: 'v1' } })
    .mockResolvedValueOnce({ data: 'YQ==' })
    .mockResolvedValueOnce({ page: { next: 'v1' } });
  const archive = await collectArchive(send);
  expect(archive.records).toHaveLength(3);
  expect(archive.files[0].data).toBe('YQ==');
  expect(JSON.stringify(archive)).not.toContain('private');
  send
    .mockResolvedValueOnce({ page: { records: [], next: 'v1' } })
    .mockResolvedValueOnce({ page: { reset: true, next: 'v2' } });
  await expect(collectArchive(send)).rejects.toThrow();
});
