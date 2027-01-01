// Run only with an isolated Compose project. The CI job owns its volume and teardown.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { exercisePersistence } from './collaboration-persistence.mjs';
import { exerciseLoad } from './collaboration-load.mjs';

assert.match(process.env.COMPOSE_PROJECT_NAME ?? '', /^nooki-ci-\d+$/);
const origin = 'http://127.0.0.1:7490';
const compose = (...args) =>
  execFileSync('docker', ['compose', ...args], { encoding: 'utf8', timeout: 90000 });
const owner = compose('run', '--rm', '--no-deps', '-T', 'nooki', 'owner').trim();
assert.ok(owner);
const api = async (body) => {
  const response = await fetch(origin + '/api/v1/actions', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
    body: JSON.stringify({ protocol: 1, ...body }),
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  return response.json();
};

async function start() {
  compose('up', '--detach', '--force-recreate');
  for (let attempt = 0; attempt < 30; attempt++) {
    // The port can accept connections before the service is ready.
    const response = await fetch(origin + '/api/v1/capabilities', {
      signal: AbortSignal.timeout(2000),
    }).catch(() => null);
    if (response?.ok) return response.json();
    await sleep(500);
  }
  throw Error('Nooki Server did not become ready after Compose up');
}

const before = await start();
assert.equal(before.protocol, 1);
assert.ok(before.instance);
const portal = await fetch(origin, { signal: AbortSignal.timeout(5000) });
assert.equal(portal.status, 200);
assert.match(await portal.text(), /client\.js/);
await exercisePersistence(api, async () => {
  const previous = compose('ps', '-q', 'nooki').trim();
  assert.ok(previous);
  assert.deepEqual(await start(), before);
  const current = compose('ps', '-q', 'nooki').trim();
  assert.ok(current);
  assert.notEqual(current, previous);
});
await exerciseLoad(origin, owner, null, 'Docker, release');
