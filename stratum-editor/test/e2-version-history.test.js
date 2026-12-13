// Version history: compose, debounced batches, milestones, named versions, restore.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as OT from '../engines/e1-concurrent-edit/ot.js';
import { compactOps, cloneState, applyOps, visibleBlocks, newBlock } from '../engines/e1-concurrent-edit/document-model.js';
import { SyncClient } from '../engines/e1-concurrent-edit/sync-client.js';
import { diffWords, wordDelta } from '../engines/e1-concurrent-edit/word-diff.js';
import * as db from '../engines/e2-review-store/index.js';
import { DocSession } from '../engines/e1-concurrent-edit/sequencer.js';
import { verifyDocument } from '../engines/e4-crypto-audit/audit-chain.js';

// ---------------------------------------------------------------- Pure tests (no database)
test('compose(a, b) equals applying a then b (4,000 random cases)', () => {
  // seeded LCG
  let seed = 3;
  const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

  const randomEdit = (text) => {
    const at = Math.floor(random() * (text.length + 1));
    const deleteCount = Math.floor(random() * Math.min(4, text.length - at + 1));
    return text.slice(0, at) + 'xyz '.slice(0, Math.floor(random() * 4)) + text.slice(at + deleteCount);
  };

  for (let i = 0; i < 4000; i++) {
    const s0 = 'abc def ghi'.slice(0, Math.floor(random() * 12));
    const s1 = randomEdit(s0);
    const s2 = randomEdit(s1);
    const composed = OT.compose(OT.fromDiff(s0, s1), OT.fromDiff(s1, s2));
    assert.equal(OT.apply(s0, composed), s2);
  }
});

test('compactOps merges a keystroke burst into one op', () => {
  let text = '';
  const ops = [];
  for (const ch of 'The Receiving Party shall') {
    ops.push({ t: 'text', id: 'b1', op: OT.fromDiff(text, text + ch) });
    text += ch;
  }
  const compacted = compactOps(ops);
  assert.equal(compacted.length, 1);
  assert.equal(OT.apply('', compacted[0].op), 'The Receiving Party shall');
});

test('debounced typing sends few batches and flushes at word boundaries', async () => {
  const sent = [];
  const blockId = crypto.randomUUID();
  const initial = { title: '', content: [blockId], blocks: { [blockId]: newBlock(blockId) } };
  const client = new SyncClient({ clientId: 'c', send: (msg) => sent.push(msg), flushDelay: 40, maxWait: 1000 });
  client.reset(cloneState(initial), 0);
  client.connected = true;

  const type = (text, flushAtSpaces) => {
    for (const ch of text) {
      const current = client.view.blocks[blockId].text;
      client.local([{ t: 'text', id: blockId, op: OT.fromDiff(current, current + ch) }], { immediate: flushAtSpaces && /\s/.test(ch) });
    }
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // act as the server: confirm the next sent batch as the next revision
  let acked = 0;
  const ackNext = () => {
    const { seq, ops } = sent[acked++];
    client.receive({ rev: acked, clientId: 'c', seq, ops });
  };

  type('Confidential', false);
  assert.equal(sent.length, 0, 'nothing sent while typing inside a word');
  await sleep(80);
  assert.equal(sent.length, 1, 'one batch after the debounce window');
  assert.equal(sent[0].ops.length, 1, 'keystrokes merged into one op');
  ackNext();

  type(' Information means', true);
  assert.ok(sent.length >= 2, 'a space is sent immediately');
  for (let i = 0; i < 50 && client.dirty; i++) {
    if (acked < sent.length) ackNext();
    else await sleep(80);
  }

  assert.equal(client.dirty, false);
  assert.equal(client.view.blocks[blockId].text, 'Confidential Information means');
  assert.ok(sent.length < 'Confidential Information means'.length / 3, `only ${sent.length} batches for 30 keystrokes`);
});

test('diffWords reconstructs both texts; wordDelta counts words', () => {
  const pieces = diffWords('The Party shall pay within 30 days.', 'The Client shall pay within 45 days.');
  assert.equal(pieces.filter((p) => p.t !== 'add').map((p) => p.s).join(''), 'The Party shall pay within 30 days.');
  assert.equal(pieces.filter((p) => p.t !== 'del').map((p) => p.s).join(''), 'The Client shall pay within 45 days.');
  assert.deepEqual(wordDelta('a b c', 'a x c d'), { added: 2, removed: 1 });
});

test('a mark op changes nothing', () => {
  const state = { title: 't', content: [], blocks: {} };
  const copy = cloneState(state);
  applyOps(copy, [{ t: 'mark', kind: 'restore', rev: 3 }]);
  assert.deepEqual(copy, state);
});

// ---------------------------------------------------------------- Database-backed tests
const runTag = crypto.randomBytes(3).toString('hex');
const owner = { ...(await db.registerUser({ username: `hist_${runTag}`, name: 'History Owner', password: 'secret-123' })), role: 'owner' };
const editor = { ...(await db.registerUser({ username: `hist2_${runTag}`, name: 'History Editor', password: 'secret-123' })), role: 'editor' };

async function newSession() {
  const doc = await db.createDocument({ user: owner, firstBlockId: crypto.randomUUID() });
  await db.setMember(doc.id, owner, editor.username, 'editor');
  const loaded = await db.loadDocument(doc.id);
  const session = new DocSession({
    docId: doc.id,
    state: loaded.state,
    rev: loaded.rev,
    persist: (entry, nextState) => db.persistBatch(doc.id, entry, nextState),
    loadOps: (fromRev, toRev) => db.loadOps(doc.id, fromRev, toRev),
  });
  let seq = 0;
  session.as = (user, ops) => session.submit({
    clientId: `t-${user.username}`, user, role: user.role, baseRev: session.rev, seq: ++seq, ops,
  });
  return session;
}

test('history groups revisions into milestones per author, with word counts and names', async () => {
  const session = await newSession();
  const blockId = session.state.content[0];

  const typeWords = async (user, words) => {
    for (const word of words) {
      const text = session.state.blocks[blockId].text;
      await session.as(user, [{ t: 'text', id: blockId, op: OT.fromDiff(text, text + word + ' ') }]);
    }
  };

  await typeWords(owner, ['This', 'Agreement', 'is', 'binding']);
  await db.nameVersion(session.docId, owner, session.rev, 'Draft v1');
  await typeWords(editor, ['on', 'both', 'Parties']);
  await session.as(editor, [{ t: 'review', id: blockId, action: 'submit' }]);

  const history = await db.historyMilestones(session.docId);
  assert.equal(history.revision, 8);
  assert.equal(history.milestones.length, 2, 'two authors -> two milestones');

  const [latest, first] = history.milestones;
  assert.equal(latest.userName, 'History Editor');
  assert.equal(latest.wordsAdded, 3);
  assert.ok(latest.events.includes('Submitted for review'));
  assert.equal(first.wordsAdded, 4);
  assert.deepEqual(first.names, [{ revision: 4, name: 'Draft v1' }]);
  assert.equal(history.names[0].name, 'Draft v1');

  await db.nameVersion(session.docId, owner, 4, 'Client ready');
  assert.equal((await db.versionNames(session.docId))[0].name, 'Client ready');

  const verification = await verifyDocument(db.pool, session.docId);
  assert.ok(verification.valid, JSON.stringify(verification.issues));
});

test('restore adds a signed revision and keeps history intact', async () => {
  const session = await newSession();
  const blockId = session.state.content[0];
  const extraBlockId = crypto.randomUUID();

  await session.as(owner, [{ t: 'text', id: blockId, op: OT.fromDiff('', 'Original clause text.') }]);
  const revToRestore = session.rev;
  await session.as(owner, [
    { t: 'text', id: blockId, op: OT.fromDiff('Original clause text.', 'Rewritten clause.') },
    { t: 'insert', id: extraBlockId, after: blockId, type: 'numbered_list', text: 'Extra clause', props: {} },
  ]);

  const target = (await db.stateAt(session.docId, revToRestore)).state;
  const current = session.state;
  await session.as(owner, [
    { t: 'mark', kind: 'restore', rev: revToRestore },
    { t: 'text', id: blockId, op: OT.fromDiff(current.blocks[blockId].text, target.blocks[blockId].text) },
    { t: 'delete', id: extraBlockId },
  ]);

  assert.deepEqual(visibleBlocks(session.state).map((b) => b.text), visibleBlocks(target).map((b) => b.text));
  assert.equal(session.rev, revToRestore + 2, 'restore adds a revision; nothing is rewritten');

  const { rows } = await db.pool.query(
    `SELECT payload FROM audit_log WHERE document_id = $1 AND event_type = 'version_restored'`, [session.docId]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].payload.restoredTo, revToRestore);

  const history = await db.historyMilestones(session.docId);
  assert.equal(history.milestones[0].restoredTo, revToRestore);

  const verification = await verifyDocument(db.pool, session.docId);
  assert.ok(verification.valid, JSON.stringify(verification.issues));
});

test('a viewer cannot restore', async () => {
  const session = await newSession();
  await assert.rejects(
    session.submit({ clientId: 'v', user: owner, role: 'viewer', baseRev: session.rev, seq: 1, ops: [{ t: 'mark', kind: 'restore', rev: 0 }] }),
    /cannot restore/);
});

after(async () => {
  await db.pool.query('UPDATE documents SET archived = true WHERE created_by = $1', [owner.id]);
  await db.pool.end();
});
