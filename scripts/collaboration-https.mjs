// Standalone host behind a real TLS terminator. All sockets and trust settings are local to the test.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { exercisePersistence } from './collaboration-persistence.mjs';

const bin = path.resolve(
  'target/debug/nooki-server' + (process.platform === 'win32' ? '.exe' : '')
);
const directory = await mkdtemp(path.join(tmpdir(), 'nooki-tls-'));
const host = '127.0.0.1';
const reserve = net.createServer();
const listen = async (server) => {
  server.listen(0, host);
  await once(server, 'listening');
  return server.address().port;
};
let proxy, child, port;
async function stop() {
  if (child && child.exitCode === null && !child.signalCode) {
    const closed = once(child, 'exit');
    child.kill('SIGKILL');
    await closed;
  }
}
try {
  const openssl = process.env.OPENSSL || 'openssl';
  execFileSync(
    openssl,
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      'test.key',
      '-out',
      'test.crt',
    ],
    { cwd: directory, stdio: 'pipe', windowsHide: true }
  );
  const cert = await readFile(path.join(directory, 'test.crt'));
  const key = await readFile(path.join(directory, 'test.key'));
  port = await listen(reserve);
  proxy = https.createServer({ cert, key }, (req, res) => {
    const upstream = http.request(
      { host, port, path: req.url, headers: req.headers, method: req.method },
      (incoming) => {
        res.writeHead(incoming.statusCode, incoming.headers);
        incoming.pipe(res);
      }
    );
    upstream.on('error', () => {
      res.writeHead(502);
      res.end();
    });
    req.pipe(upstream);
  });
  proxy.on('upgrade', (req, socket, head) => {
    const upstream = net.connect(port, host, () => {
      const lines = Object.entries(req.headers).map(([k, v]) => k + ': ' + v);
      upstream.write(['GET ' + req.url + ' HTTP/1.1', ...lines, '', ''].join('\r\n'));
      upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    socket.on('close', () => upstream.destroy());
  });
  const origin = 'https://' + host + ':' + (await listen(proxy));
  const env = {
    ...process.env,
    NOOKI_BIND: host + ':' + port,
    NOOKI_ORIGIN: origin,
    NOOKI_DATA: directory,
  };
  const owner = execFileSync(bin, ['owner'], { env, encoding: 'utf8' }).trim();
  const launch = async () => {
    child = spawn(bin, [], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
    const [chunk] = await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw Error('Host did not start');
      }),
    ]);
    assert.ok(chunk.toString().includes(origin));
  };
  const call = ({ body, headers = {}, ca = cert, servername, upgrade = false } = {}) =>
    new Promise((resolve, reject) => {
      const target = upgrade ? '/api/v1/watch' : body ? '/api/v1/actions' : '/api/v1/capabilities';
      const request = https.request(
        origin + target,
        {
          ca,
          servername,
          agent: false,
          timeout: 5000,
          method: body ? 'POST' : 'GET',
          headers: {
            Origin: origin,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(upgrade
              ? {
                  Connection: 'Upgrade',
                  Upgrade: 'websocket',
                  'Sec-WebSocket-Version': '13',
                  'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
                }
              : {}),
            ...headers,
          },
        },
        (response) => {
          let data = '';
          response.on('data', (chunk) => {
            data += chunk;
          });
          response.on('end', () =>
            resolve({ status: response.statusCode, headers: response.headers, data })
          );
        }
      );
      request.on('upgrade', (res, socket) => {
        socket.destroy();
        resolve({ status: res.statusCode });
      });
      request.on('timeout', () => request.destroy(Error('Request timed out')));
      request.on('error', reject);
      request.end(body ? JSON.stringify({ protocol: 1, ...body }) : undefined);
    });
  // An occupied port must fail before opening the data directory.
  const collision = spawn(bin, [], {
    env,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    timeout: 5000,
  });
  let reason = '';
  collision.stderr.setEncoding('utf8').on('data', (s) => {
    reason += s;
  });
  const [code] = await once(collision, 'close');
  assert.notEqual(code, 0);
  assert.match(reason, /Port .*occupé/);
  await new Promise((resolve) => reserve.close(resolve));
  await launch();
  await assert.rejects(call({ ca: [] }), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  await assert.rejects(call({ servername: 'wrong.invalid' }), {
    code: 'ERR_TLS_CERT_ALTNAME_INVALID',
  });
  const info = JSON.parse((await call()).data);
  assert.equal(info.protocol, 1);
  const body = { action: 'list' };
  const login = await call({ body, headers: { Authorization: 'Bearer ' + owner } });
  assert.equal(login.status, 200);
  const cookie = login.headers['set-cookie'][0];
  for (const part of ['__Host-nooki=', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/'])
    assert.ok(cookie.includes(part));
  assert.ok(!login.data.includes(owner));
  const headers = { Cookie: cookie.split(';')[0] };
  const wrong = { ...headers, Origin: 'https://other.invalid' };
  assert.equal((await call({ body, headers: wrong })).status, 403);
  assert.equal((await call({ upgrade: true, headers: wrong })).status, 403);
  assert.equal((await call({ upgrade: true })).status, 401);
  assert.equal((await call({ upgrade: true, headers })).status, 101);
  const api = async (body) => {
    const response = await call({ body, headers });
    assert.equal(response.status, 200);
    return JSON.parse(response.data);
  };
  await exercisePersistence(api, async () => {
    const projects = (await api(body)).projects;
    await stop();
    assert.equal((await call()).status, 502);
    await launch();
    assert.deepEqual(JSON.parse((await call()).data), info);
    assert.deepEqual((await api(body)).projects, projects);
  });
  console.log(
    'HTTPS passed: certificate trust and name, secure session, origin checks, WSS, occupied port, restart.'
  );
} finally {
  await stop();
  reserve.close();
  proxy?.close();
  await rm(directory, { force: true, recursive: true });
}
