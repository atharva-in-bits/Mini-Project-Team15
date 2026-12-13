// E3: real HTTP + WebSocket server on a free port.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import * as OT from '../engines/e1-concurrent-edit/ot.js';
import { start } from '../engines/e3-sync-transport/server.js';
import { pool } from '../engines/e2-review-store/index.js';

let server;
let baseUrl;
const runTag = crypto.randomBytes(3).toString('hex');

before(async () => {
  server = start({ port: 0, tls: false, quiet: true });
  await new Promise((resolve) => (server.httpServer.listening ? resolve() : server.httpServer.once('listening', resolve)));
  baseUrl = `http://localhost:${server.httpServer.address().port}`;
});

after(async () => {
  server.close();
  await pool.end();
});

async function createAccount(name) {
  const res = await fetch(baseUrl + '/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: `${name}_${runTag}`, name, password: 'pass-12345' }),
  });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const post = (path, body) => fetch(baseUrl + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body || {}),
  }).then((r) => r.json());
  return { username: `${name}_${runTag}`, cookie, post };
}

function connect(account, docId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(baseUrl.replace('http', 'ws') + '/ws', { headers: { cookie: account.cookie, origin: baseUrl } });
    const inbox = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      inbox.push(msg);
      if (msg.type === 'snapshot') resolve({ ws, inbox, snap: msg });
    });
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', docId, clientId: crypto.randomUUID(), rev: null })));
    ws.on('unexpected-response', (_req, res) => reject(new Error(String(res.statusCode))));
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('security headers; only browser E1 modules are served', async () => {
  const res = await fetch(baseUrl + '/');
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');

  assert.equal((await fetch(baseUrl + '/e1/ot.js')).status, 200);
  assert.equal((await fetch(baseUrl + '/e1/sequencer.js')).status, 404);

  assert.equal((await fetch(baseUrl + '/api/documents')).status, 401);
});

test('WebSocket refuses unauthenticated and cross-origin upgrades', async () => {
  const upgradeStatus = (options) => new Promise((resolve) => {
    const ws = new WebSocket(baseUrl.replace('http', 'ws') + '/ws', options);
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
    ws.on('open', () => {
      ws.close();
      resolve(101);
    });
  });

  assert.equal(await upgradeStatus({}), 401);

  const account = await createAccount('origin');
  assert.equal(await upgradeStatus({ headers: { cookie: account.cookie, origin: 'http://evil.example' } }), 401);
});

test('ordered broadcast, viewer edits rejected, replay on reconnect', async () => {
  const owner = await createAccount('owner');
  const viewer = await createAccount('viewer');
  const doc = await owner.post('/api/documents');
  await owner.post(`/api/documents/${doc.id}/members`, { username: viewer.username, role: 'viewer' });

  const ownerConn = await connect(owner, doc.id);
  const viewerConn = await connect(viewer, doc.id);
  const blockId = ownerConn.snap.state.content[0];

  let text = '';
  for (let seq = 1; seq <= 5; seq++) {
    const next = text + `w${seq} `;
    ownerConn.ws.send(JSON.stringify({ type: 'ops', baseRev: seq - 1, seq, ops: [{ t: 'text', id: blockId, op: OT.fromDiff(text, next) }] }));
    text = next;
    await wait(60);
  }

  viewerConn.ws.send(JSON.stringify({ type: 'ops', baseRev: 5, seq: 1, ops: [{ t: 'text', id: blockId, op: OT.fromDiff(text, 'hacked') }] }));
  await wait(400);

  const revisionsIn = (inbox) => inbox.filter((m) => m.type === 'ops').map((m) => m.rev);
  assert.deepEqual(revisionsIn(ownerConn.inbox), [1, 2, 3, 4, 5]);
  assert.deepEqual(revisionsIn(viewerConn.inbox), [1, 2, 3, 4, 5]);
  assert.ok(viewerConn.inbox.some((m) => m.type === 'error' && /cannot edit/.test(m.message)));

  const reconnected = await new Promise((resolve) => {
    const ws = new WebSocket(baseUrl.replace('http', 'ws') + '/ws', { headers: { cookie: viewer.cookie, origin: baseUrl } });
    const inbox = [];
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', docId: doc.id, clientId: 'r', rev: 2 })));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      inbox.push(msg);
      if (msg.type === 'ready') resolve({ ws, inbox });
    });
  });
  assert.deepEqual(revisionsIn(reconnected.inbox), [3, 4, 5]);

  for (const conn of [ownerConn, viewerConn, reconnected]) conn.ws.close();
});
