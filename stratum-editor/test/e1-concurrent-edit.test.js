// E1: random concurrent editing converges with no lost edits (NFR-01 / NFR-02).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as OT from '../engines/e1-concurrent-edit/ot.js';
import { emptyState, cloneState, visibleBlocks, BLOCK_TYPES, newBlock, isLocked } from '../engines/e1-concurrent-edit/document-model.js';
import { SyncClient } from '../engines/e1-concurrent-edit/sync-client.js';
import { DocSession } from '../engines/e1-concurrent-edit/sequencer.js';

// ---------------------------------------------------------------- text OT core

test('transform satisfies TP1 on 5,000 random op pairs', () => {
  const random = mulberry(1);
  for (let i = 0; i < 5000; i++) {
    const text = randText(random, 12);
    const a = OT.fromDiff(text, randEdit(random, text));
    const b = OT.fromDiff(text, randEdit(random, text));
    const [aPrime, bPrime] = OT.transform(a, b);
    assert.equal(OT.apply(OT.apply(text, a), bPrime), OT.apply(OT.apply(text, b), aPrime));
  }
});

test('fromDiff uses the caret for ambiguous inserts and keeps surrogate pairs intact', () => {
  assert.deepEqual(OT.fromDiff('aa', 'aaa', 1), ['a', 2]);
  assert.deepEqual(OT.fromDiff('aa', 'aaa'), [2, 'a']);

  const op = OT.fromDiff('x😀y', 'x😁y');
  assert.equal(OT.apply('x😀y', op), 'x😁y');
  assert.ok(op.every((c) => typeof c !== 'string' || !/^[\udc00-\udfff]/.test(c)));
});

// ---------------------------------------------------------------- full system simulation
// N clients + one server in memory. Delivery order is random, but FIFO per client.
async function simulate({ clients: clientCount, opsPerClient, seed, insertOnly = false, reviews = false }) {
  const random = mulberry(seed);

  const firstBlockId = crypto.randomUUID();
  const initial = emptyState();
  initial.content.push(firstBlockId);
  initial.blocks[firstBlockId] = newBlock(firstBlockId);
  const server = new DocSession({ docId: 'd', state: cloneState(initial), rev: 0 });

  const toServer = [];
  const toClient = [];
  const clients = [];
  for (let i = 0; i < clientCount; i++) {
    toClient[i] = [];
    const client = new SyncClient({ clientId: `c${i}`, send: (msg) => toServer.push({ i, msg }) });
    client.reset(cloneState(initial), 0);
    client.connected = true;
    clients.push(client);
  }

  // with reviews: client 0 is the owner, the last 3 are reviewers, the rest editors
  const roleOf = (i) => (!reviews || i === 0 ? 'owner' : i >= clientCount - 3 ? 'reviewer' : 'editor');

  const markers = [];
  let opsLeft = clientCount * opsPerClient;
  const opsMade = new Array(clientCount).fill(0);

  async function deliverOneToServer() {
    if (!toServer.length) return;
    const k = Math.floor(random() * toServer.length);
    const { i } = toServer[k];
    const oldestIndex = toServer.findIndex((m) => m.i === i);
    const { msg } = toServer.splice(oldestIndex, 1)[0];

    const entry = await server.submit({
      clientId: `c${i}`,
      user: { id: `u${i}`, name: `user${i}` },
      role: roleOf(i),
      ...msg,
    });
    if (!entry.duplicate) {
      for (let j = 0; j < clientCount; j++) toClient[j].push(entry);
    }
  }

  function deliverOneToClient(j) {
    const entry = toClient[j].shift();
    if (entry) assert.equal(clients[j].receive(entry), 'ok');
  }

  while (opsLeft > 0 || toServer.length || toClient.some((queue) => queue.length)) {
    const roll = random();
    if (opsLeft > 0 && roll < 0.45) {
      const i = Math.floor(random() * clientCount);
      if (opsMade[i] >= opsPerClient) continue;
      opsMade[i]++;
      opsLeft--;
      const marker = reviews && random() < 0.15
        ? randomReviewOp(random, clients[i], roleOf(i))
        : randomLocalOp(random, clients[i], insertOnly, roleOf(i));
      if (marker) markers.push(marker);
    } else if (roll < 0.7) {
      await deliverOneToServer();
    } else {
      deliverOneToClient(Math.floor(random() * clientCount));
    }
  }

  for (const client of clients) {
    assert.equal(client.dirty, false);
    assert.equal(client.rev, server.rev);
    assert.deepEqual(client.view, server.state);
    assert.deepEqual(client.confirmed, server.state);
  }

  if (insertOnly) {
    const allText = visibleBlocks(server.state).map((b) => b.text).join('\n');
    for (const marker of markers) assert.ok(allText.includes(marker), `lost edit ${marker}`);
  }
  return server;
}

test('10 clients x 1000 random ops converge', async () => {
  const server = await simulate({ clients: 10, opsPerClient: 1000, seed: 42 });
  assert.ok(server.rev > 0);
});

test('10 clients x 1000 ops converge with concurrent review actions', async () => {
  const server = await simulate({ clients: 10, opsPerClient: 1000, seed: 99, reviews: true });
  const statuses = Object.values(server.state.blocks).map((b) => b.review.status);
  assert.ok(statuses.includes('approved') || statuses.includes('under_review') || statuses.includes('rejected'));
});

test('10 clients x 1000 inserts: no edit is lost', async () => {
  await simulate({ clients: 10, opsPerClient: 1000, seed: 7, insertOnly: true });
});

// ---------------------------------------------------------------- helpers

function randomReviewOp(random, client, role) {
  const visible = visibleBlocks(client.view);
  const pickWhere = (condition) => {
    const matches = visible.filter(condition);
    return matches[Math.floor(random() * matches.length)];
  };

  if (role === 'reviewer') {
    const block = pickWhere((b) => b.review.status === 'under_review' && b.review.hash);
    if (block) {
      client.local([{ t: 'review', id: block.id, action: random() < 0.6 ? 'approve' : 'reject', hash: block.review.hash, comment: 'r' }]);
    }
  } else if (role === 'owner' && random() < 0.5) {
    const block = pickWhere((b) => isLocked(b));
    if (block) client.local([{ t: 'review', id: block.id, action: 'reopen' }]);
  } else {
    const block = pickWhere((b) => !isLocked(b) && b.type !== 'divider');
    if (block) client.local([{ t: 'review', id: block.id, action: 'submit' }]);
  }
  return null;
}

function randomLocalOp(random, client, insertOnly, role = 'owner') {
  if (role === 'reviewer') return null;
  const editableBlocks = visibleBlocks(client.view).filter((b) => !isLocked(b));
  if (!editableBlocks.length) return null;
  const pickBlock = () => editableBlocks[Math.floor(random() * editableBlocks.length)];
  const roll = random();

  if (insertOnly || roll < 0.6) {
    const block = pickBlock();

    if (insertOnly) {
      const marker = `<${client.clientId}:${Math.floor(random() * 1e9)}>`;
      if (random() < 0.1) {
        client.local([{ t: 'insert', id: crypto.randomUUID(), after: block.id, type: 'paragraph', text: marker, props: {} }]);
        return marker;
      }
      const cutPoints = [0, block.text.length];
      for (let k = 0; k < block.text.length; k++) {
        if (block.text[k] === '>') cutPoints.push(k + 1);
      }
      const at = cutPoints[Math.floor(random() * cutPoints.length)];
      const newText = block.text.slice(0, at) + marker + block.text.slice(at);
      client.local([{ t: 'text', id: block.id, op: OT.fromDiff(block.text, newText) }]);
      return marker;
    }

    client.local([{ t: 'text', id: block.id, op: OT.fromDiff(block.text, randEdit(random, block.text)) }]);
  } else if (roll < 0.75) {
    const block = pickBlock();
    const newId = crypto.randomUUID();
    const at = Math.floor(random() * (block.text.length + 1));
    client.local([
      { t: 'text', id: block.id, op: OT.fromDiff(block.text, block.text.slice(0, at)) },
      { t: 'insert', id: newId, after: block.id, type: 'paragraph', text: block.text.slice(at), props: {} },
    ]);
  } else if (roll < 0.83) {
    if (editableBlocks.length > 1) client.local([{ t: 'delete', id: pickBlock().id }]);
  } else if (roll < 0.92) {
    // keep the random() call order: block, type, checked
    const block = pickBlock();
    const randomType = BLOCK_TYPES[Math.floor(random() * BLOCK_TYPES.length)];
    client.local([{ t: 'set', id: block.id, type: randomType, props: { checked: random() < 0.5 } }]);
  } else if (roll < 0.96) {
    const moving = pickBlock();
    const target = pickBlock();
    client.local([{ t: 'move', id: moving.id, after: random() < 0.2 ? null : target.id }]);
  } else {
    client.local([{ t: 'text', id: 'title', op: OT.fromDiff(client.view.title, randEdit(random, client.view.title)) }]);
  }
  return null;
}

function randText(random, maxLength) {
  let text = '';
  const length = Math.floor(random() * maxLength);
  for (let i = 0; i < length; i++) text += 'abc '[Math.floor(random() * 4)];
  return text;
}

function randEdit(random, text) {
  const at = Math.floor(random() * (text.length + 1));
  const deleteCount = random() < 0.4 ? Math.floor(random() * Math.min(4, text.length - at + 1)) : 0;
  return text.slice(0, at) + randText(random, 5) + text.slice(at + deleteCount);
}

// mulberry32: small seeded PRNG so runs are repeatable
function mulberry(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
