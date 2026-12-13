// NFR-04: offline edits are replayed and converge after reconnecting.
// Usage: npm start, then npm run check:reconnect
import WebSocket from 'ws';
import crypto from 'node:crypto';
import 'dotenv/config';
import * as OT from '../engines/e1-concurrent-edit/ot.js';
import { visibleBlocks } from '../engines/e1-concurrent-edit/document-model.js';
import { SyncClient } from '../engines/e1-concurrent-edit/sync-client.js';

const baseUrl = `http://localhost:${process.env.PORT || 3000}`;

const registerRes = await fetch(baseUrl + '/api/auth/register', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    username: `reconnect_${crypto.randomBytes(3).toString('hex')}`,
    name: 'Reconnect test',
    password: 'demo-pass-123',
  }),
});
const cookie = registerRes.headers.get('set-cookie').split(';')[0];
const doc = await (await fetch(baseUrl + '/api/documents', { method: 'POST', headers: { cookie } })).json();

function makeClient() {
  const client = new SyncClient({
    clientId: crypto.randomUUID(),
    send: (msg) => client.ws?.readyState === 1 && client.ws.send(JSON.stringify(msg)),
  });
  client.loaded = false;

  client.connect = () => new Promise((resolve) => {
    client.ws = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws`, { headers: { cookie, origin: baseUrl } });

    client.ws.on('open', () => {
      const rev = client.loaded ? client.rev : null;
      client.ws.send(JSON.stringify({ type: 'hello', docId: doc.id, clientId: client.clientId, rev }));
    });

    client.ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'snapshot') {
        client.reset(msg.state, msg.rev);
        client.loaded = true;
        client.connected = true;
        resolve();
      } else if (msg.type === 'ops') {
        client.receive(msg);
      } else if (msg.type === 'ready') {
        client.connected = true;
        client.resend();
        resolve();
      }
    });

    client.ws.on('close', () => { client.connected = false; });
  });

  return client;
}

const typeText = (client, text) => {
  const blockId = visibleBlocks(client.view)[0].id;
  for (const ch of text) {
    const current = client.view.blocks[blockId].text;
    client.local([{ t: 'text', id: blockId, op: OT.fromDiff(current, current + ch) }]);
  }
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const clientA = makeClient();
const clientB = makeClient();
await clientA.connect();
await clientB.connect();

typeText(clientA, 'online. ');
await wait(300);

clientA.ws.terminate();
await wait(100);
typeText(clientA, 'typed while offline. ');
typeText(clientB, 'B kept working. ');
await wait(300);
console.log('A offline, unsent ops:', clientA.pending.length + (clientA.sent ? clientA.sent.ops.length : 0));

await clientA.connect();
await wait(800);

const textA = visibleBlocks(clientA.view)[0].text;
const textB = visibleBlocks(clientB.view)[0].text;
console.log('A:', JSON.stringify(textA));
console.log('B:', JSON.stringify(textB));

const ok = textA === textB && !clientA.dirty && !clientB.dirty &&
  textA.includes('typed while offline') && textA.includes('B kept working');
console.log('converged after reconnect:', ok);

clientA.ws.close();
clientB.ws.close();
process.exit(ok ? 0 : 1);
