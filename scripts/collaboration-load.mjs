import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cpus, platform } from 'node:os';

// Called against an isolated loopback process from test-collaboration.mjs.
export async function exerciseLoad(origin, owner, browser) {
  const request = async (token, body) => {
    const response = await fetch(origin + '/api/v1/actions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ protocol: 1, ...body }),
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const clients = [owner];
  for (let i = 1; i < 5; i++) {
    const { code } = await request(owner, { action: 'pair_code' });
    clients.push((await request('', { action: 'pair', code })).token);
  }
  async function snapshot(token, project, from = '') {
    const result = [];
    let cursor = from;
    for (;;) {
      const { page, more } = await request(token, { action: 'changes', project, cursor });
      assert.equal(page.from, cursor);
      if (cursor) assert.equal(page.reset, false);
      result.push(...page.records);
      cursor = page.next;
      if (!more) return { result, cursor };
    }
  }
  console.log(
    platform(),
    cpus()[0]?.model,
    'loopback, debug, 5 sessions, 256 bytes per description'
  );
  for (let run = 1; run <= 3; run++) {
    const projects = [];
    for (const name of ['One', 'Two']) {
      const { project } = await request(owner, {
        action: 'create',
        team: 'Run ' + run,
        name,
        rights: { ticket: 4, page: 4 },
      });
      projects.push(project);
    }
    const items = Array.from({ length: 1100 }, (_, i) => ({
      action: 'apply',
      project: projects[i % 2],
      change: {
        key: randomUUID(),
        edit: {
          id: randomUUID(),
          kind: i >= 1000 ? 'page' : 'ticket',
          revision: 0,
          fields: { title: 'Item ' + i, [i >= 1000 ? 'body' : 'description']: 'x'.repeat(256) },
        },
      },
    }));
    const submit = async (token, body) => {
      const result = await request(token, body);
      assert.equal(result.status, 'accepted');
      assert.equal(result.value.id, body.change.edit.id);
      return result.value;
    };
    const start = performance.now();
    await Promise.all(
      clients.map(async (token, n) => {
        for (let i = n; i < items.length; i += clients.length) await submit(token, items[i]);
      })
    );
    const bulkMs = performance.now() - start;
    const slow = await snapshot(clients[4], projects[0]);
    assert.equal(slow.result.length, 550);
    assert.equal((await snapshot(clients[1], projects[1])).result.length, 550);
    let cursor = slow.cursor;
    const updates = slow.result
      .filter((r) => r.kind === 'ticket')
      .slice(0, 100)
      .map((base) => ({
        action: 'apply',
        project: projects[0],
        change: {
          key: randomUUID(),
          base,
          edit: { ...base, fields: { ...base.fields, title: 'Updated ' + base.id } },
        },
      }));
    const propagation = [];
    const rendered = [];
    const page = await browser?.newPage();
    if (page) {
      page.setDefaultTimeout(10000);
      await page.goto(origin);
      await page.locator('#login [name=code]').fill(clients[3]);
      await page.locator('[value=session]').click();
      await page.locator('#workspace').waitFor();
      await page.locator('#projects').selectOption(projects[0]);
      await page.getByText('Page 1 / 20 · 500 éléments', { exact: true }).waitFor();
      assert.equal(await page.locator('#content article h3').count(), 25);
      await page.getByRole('button', { name: 'Plus anciens' }).click();
      await page.getByText('Page 2 / 20 · 500 éléments', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Plus récents' }).click();
    }
    const resume = performance.now();
    for (const op of updates) {
      await submit(clients[0], op);
      const ack = performance.now();
      const delta = await snapshot(clients[1], projects[0], cursor);
      propagation.push(performance.now() - ack);
      assert.equal(delta.result.length, 1);
      assert.equal(delta.result[0].fields.title, op.change.edit.fields.title);
      if (page) {
        await page.waitForFunction(
          (title) =>
            Array.from(document.querySelectorAll('#content h3')).some(
              (h) => h.textContent === title
            ),
          op.change.edit.fields.title
        );
        rendered.push(performance.now() - ack);
      }
      cursor = delta.cursor;
    }
    const resumeMs = performance.now() - resume;
    await page?.close();
    for (const op of updates) assert.equal((await submit(clients[0], op)).revision, 2);
    const replay = await snapshot(clients[4], projects[0], slow.cursor);
    assert.deepEqual(
      new Set(replay.result.map((r) => r.id)),
      new Set(updates.map((op) => op.change.edit.id))
    );
    assert.equal(replay.result.length, 100);
    assert.equal((await snapshot(clients[2], projects[0], cursor)).result.length, 0);
    console.log(
      JSON.stringify({
        run,
        bulkMs: Math.round(bulkMs),
        resumeAndReadMs: Math.round(resumeMs),
        immediateReadP95Ms: Math.ceil(propagation.sort((a, b) => a - b)[94]),
        chromeDomP95Ms: page ? Math.ceil(rendered.sort((a, b) => a - b)[94]) : undefined,
        replayed: 100,
        duplicates: 0,
      })
    );
  }
}
