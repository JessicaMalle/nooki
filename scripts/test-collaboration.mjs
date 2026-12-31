// Run after "cargo build -p nooki-server -p docnook-cli". Uses an isolated instance.
import { JSDOM } from 'jsdom';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const file = path.resolve(
  'target/debug/nooki-server' + (process.platform === 'win32' ? '.exe' : '')
);
const directory = await mkdtemp(path.join(tmpdir(), 'nooki-web-test-'));
const env = { ...process.env, NOOKI_DATA: directory, NOOKI_BIND: '127.0.0.1:0' };
delete env.NOOKI_ORIGIN;
let child, dom;
try {
  const owner = execFileSync(file, ['owner'], { env, encoding: 'utf8' }).trim();
  child = spawn(file, [], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  const [chunk] = await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('Startup failed');
    }),
  ]);
  const origin = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(origin);
  const api = async (body) => {
    const response = await fetch(origin + '/api/v1/actions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
      body: JSON.stringify({ protocol: 1, ...body }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const { project } = await api({
    action: 'create',
    team: 'Studio',
    name: 'Aetherloom',
    rights: { ticket: 4, portal: 4, agent: 4, file: 4, chat: 4, git: 4 },
  });
  const { invite } = await api({ project, action: 'invite', rights: { portal: 2 } });
  const race = await api({ project, action: 'invite', rights: { portal: 1 } });
  const results = await Promise.all(
    ['One', 'Two'].map((name) =>
      fetch(origin + '/api/v1/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ protocol: 1, action: 'accept', name, invite: race.invite }),
      })
    )
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  const html = await (await fetch(origin)).text();
  const client = await (await fetch(origin + '/client.js')).text();
  const cli = path.resolve('target/debug/nooki' + (process.platform === 'win32' ? '.exe' : ''));
  const seen = [];
  const incompatible = createServer((req, res) => {
    seen.push([req.method, req.url, !!req.headers.authorization]);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ protocol: 99 }));
  });
  incompatible.listen(0, '127.0.0.1');
  await once(incompatible, 'listening');
  const future = 'http://127.0.0.1:' + incompatible.address().port;
  const session = new JSDOM(html, { url: future, runScripts: 'outside-only' });
  try {
    await assert.rejects(
      promisify(execFile)(cli, ['shared-ticket', 'report', '--text', 'Private'], {
        env: { ...env, NOOKI_AGENT_SERVER: future, NOOKI_AGENT_TOKEN: 'test-only' },
        timeout: 10000,
      }),
      /Protocole incompatible/
    );
    session.window.fetch = (url, options) => fetch(future + url, options);
    session.window.eval(client);
    const root = session.window.document;
    for (
      let i = 0;
      i < 100 && !root.getElementById('state').textContent.includes('incompatible');
      i++
    )
      await sleep(20);
    assert.match(root.getElementById('state').textContent, /Protocole incompatible/);
    assert.deepEqual(seen, Array(2).fill(['GET', '/api/v1/capabilities', false]));
  } finally {
    session.window.close();
    incompatible.close();
  }
  dom = new JSDOM(html, { url: origin, runScripts: 'outside-only' });
  const w = dom.window,
    doc = w.document;
  let cookie = '';
  w.fetch = async (route, options) => {
    const response = await fetch(origin + route, {
      ...options,
      headers: { ...options.headers, Origin: origin, Cookie: cookie },
    });
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return response;
  };
  const wait = async (predicate) => {
    for (let i = 0; i < 100; i++) {
      if (predicate()) return;
      await sleep(30);
    }
    throw Error('Timed out: ' + doc.getElementById('state').textContent);
  };
  w.eval(client);
  await sleep(120);
  doc.querySelector('[name=name]').value = 'Camille';
  doc.querySelector('[name=code]').value = invite;
  doc.querySelector('[value=invite]').click();
  await wait(() => doc.querySelector('#login article button'));
  assert.match(doc.querySelector('#login article').textContent, /Aetherloom/);
  assert.equal(cookie, '');
  doc.querySelector('#login article button').click();
  await wait(() => doc.querySelector('#content form'));
  assert.equal(doc.querySelector('#tabs').textContent, 'Portail client');
  doc.querySelector('#content [name=title]').value = 'Nouvelle demande';
  const submit = doc.querySelector('#content form button');
  submit.click();
  submit.click();
  await wait(() => doc.querySelector('#content article'));
  assert.equal(doc.querySelector('#content h3').textContent, 'Nouvelle demande');
  const snapshot = await api({ action: 'changes', project });
  assert.deepEqual(snapshot.page.records.map((r) => r.kind).sort(), ['portal', 'ticket']);
  console.log(
    'Web pilot passed: project, single-use invitation, isolated portal, request, internal ticket.'
  );
  const ticket = snapshot.page.records.find((r) => r.kind === 'ticket').id;
  const { token } = await api({ action: 'mandate', project, ticket, name: 'Pilot' });
  const run = (args, input) =>
    execFileSync(cli, args, {
      input,
      env: { ...env, NOOKI_AGENT_SERVER: origin, NOOKI_AGENT_TOKEN: token },
      encoding: 'utf8',
      timeout: 15000,
    });
  assert.equal(JSON.parse(run(['shared-ticket', 'claim'])).ticket, ticket);
  const mcp = JSON.parse(
    run(
      ['mcp'],
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'shared_ticket', arguments: { op: 'report', text: 'Fini' } },
      }) + '\n'
    )
  );
  assert.ok(!mcp.error && !mcp.result.isError);
  assert.ok(
    (await api({ action: 'changes', project })).page.records.some(
      (r) => r.kind === 'comment' && r.fields.parent === ticket && r.fields.title.endsWith('Fini')
    )
  );
  console.log('CLI and MCP pilot passed: scoped claim and final report.');
  const mandates = await Promise.all(
    ['One', 'Two'].map((name) => api({ action: 'mandate', project, ticket, name }))
  );
  const claims = await Promise.allSettled(
    mandates.map(({ token }) =>
      promisify(execFile)(cli, ['shared-ticket', 'claim'], {
        env: { ...env, NOOKI_AGENT_SERVER: origin, NOOKI_AGENT_TOKEN: token },
        timeout: 15000,
      })
    )
  );
  assert.equal(claims.filter((c) => c.status === 'fulfilled').length, 1);
  assert.match(
    claims.find((c) => c.status === 'rejected').reason.stderr,
    /Ticket déjà pris en charge/
  );
  await api({ action: 'cancel_mandate', project, ticket });
  console.log('Concurrent CLI processes passed: only one claim accepted.');
  if (process.argv.includes('--browser')) {
    const { browserPilot } = await import('./collaboration-browser.mjs');
    await browserPilot(origin, owner, api, project);
  }
  if (process.argv.includes('--archive')) {
    const { archivePilot } = await import('./collaboration-archive.mjs');
    await archivePilot(api, file, directory, env);
  }
  if (process.argv.includes('--load')) {
    dom.window.close();
    const { exerciseLoad } = await import('./collaboration-load.mjs');
    const browser = process.argv.includes('--measure-web')
      ? await (
          await import('playwright-core')
        ).chromium.launch({ channel: 'chrome', headless: true })
      : null;
    try {
      await exerciseLoad(origin, owner, browser);
    } finally {
      await browser?.close();
    }
  }
} finally {
  dom?.window.close();
  if (child && child.exitCode === null) {
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  }
  await rm(directory, { recursive: true, force: true });
}
