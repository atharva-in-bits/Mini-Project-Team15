// DB-backed tests: crash safety (NFR-05), tamper detection (NFR-06), encryption at rest (NFR-07).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as OT from '../engines/e1-concurrent-edit/ot.js';
import * as db from '../engines/e2-review-store/index.js';
import { DocSession } from '../engines/e1-concurrent-edit/sequencer.js';
import { verifyDocument, hashEntry } from '../engines/e4-crypto-audit/audit-chain.js';
import { encrypt, decrypt, canonical, sha256 } from '../engines/e4-crypto-audit/crypto.js';
import { visibleBlocks } from '../engines/e1-concurrent-edit/document-model.js';

const runTag = crypto.randomBytes(3).toString('hex');
const users = {};
for (const [key, role] of [['own', 'owner'], ['ed', 'editor'], ['rev', 'reviewer']]) {
  const user = await db.registerUser({ username: `t${key}_${runTag}`, name: `Test ${role}`, password: 'secret-123' });
  users[key] = { ...user, role };
}

async function newDoc() {
  const doc = await db.createDocument({ user: users.own, firstBlockId: crypto.randomUUID() });
  await db.setMember(doc.id, users.own, users.ed.username, 'editor');
  await db.setMember(doc.id, users.own, users.rev.username, 'reviewer');
  const loaded = await db.loadDocument(doc.id);
  const session = new DocSession({
    docId: doc.id,
    state: loaded.state,
    rev: loaded.rev,
    persist: (entry, nextState) => db.persistBatch(doc.id, entry, nextState),
    loadOps: (fromRev, toRev) => db.loadOps(doc.id, fromRev, toRev),
  });
  let seq = 0;
  session.as = (who, ops) => session.submit({
    clientId: `test-${who}`, user: users[who], role: users[who].role, baseRev: session.rev, seq: ++seq, ops,
  });
  return session;
}

async function populatedDoc() {
  const session = await newDoc();
  const first = session.state.content[0];
  await session.as('own', [{ t: 'text', id: 'title', op: OT.fromDiff('', 'Service Agreement') }]);
  await session.as('own', [{ t: 'text', id: first, op: OT.fromDiff('', 'The Provider shall deliver the Services.') }]);

  const b2 = crypto.randomUUID();
  const b3 = crypto.randomUUID();
  await session.as('ed', [{ t: 'insert', id: b2, after: first, type: 'numbered_list', text: 'Fees are payable within 30 days.', props: {} }]);
  await session.as('ed', [{ t: 'insert', id: b3, after: b2, type: 'numbered_list', text: 'Either party may terminate on notice.', props: {} }]);

  await session.as('ed', [{ t: 'review', id: b2, action: 'submit' }]);
  await session.as('rev', [{ t: 'review', id: b2, action: 'approve', hash: session.state.blocks[b2].review.hash }]);
  await session.as('ed', [{ t: 'review', id: b3, action: 'submit' }]);
  await session.as('rev', [{ t: 'review', id: b3, action: 'reject', hash: session.state.blocks[b3].review.hash, comment: 'needs notice period' }]);

  return { s: session, first, b2, b3 };
}

const snapshot = async (docId) => {
  const query = async (sql) => (await db.pool.query(sql, [docId])).rows;
  return JSON.stringify({
    doc: await query('SELECT revision, title, content, audit_seq, audit_head FROM documents WHERE id = $1'),
    blocks: await query('SELECT id, text_enc IS NOT NULL AS e, type, review_status, review_hash, locked_by, version, deleted FROM blocks WHERE document_id = $1 ORDER BY id'),
    ops: await query('SELECT count(*) FROM operations WHERE document_id = $1'),
    audit: await query('SELECT count(*) FROM audit_log WHERE document_id = $1'),
    versions: await query('SELECT count(*) FROM block_versions WHERE document_id = $1'),
    decisions: await query('SELECT count(*) FROM review_decisions WHERE document_id = $1'),
  });
};

// ---------------------------------------------------------------- NFR-05: crash safety
test('NFR-05: a crash at any stage of a lock / decision leaves no partial state', async () => {
  const session = await newDoc();
  const blockId = session.state.content[0];
  await session.as('own', [{ t: 'text', id: blockId, op: OT.fromDiff('', 'Confidential Information means all non-public information.') }]);

  const stages = ['after_document', 'after_operations', 'after_blocks', 'before_commit'];
  let casesRun = 0;

  const steps = [
    ['ed', () => ({ t: 'review', id: blockId, action: 'submit' }), 'under_review'],
    ['rev', () => ({ t: 'review', id: blockId, action: 'reject', hash: session.state.blocks[blockId].review.hash, comment: 'x' }), 'rejected'],
    ['ed', () => ({ t: 'review', id: blockId, action: 'submit' }), 'under_review'],
    ['rev', () => ({ t: 'review', id: blockId, action: 'approve', hash: session.state.blocks[blockId].review.hash }), 'approved'],
  ];

  for (const [who, makeOp, expectedStatus] of steps) {
    for (const kind of ['throw', 'kill']) {
      for (const stage of stages) {
        const dbBefore = await snapshot(session.docId);
        const memoryBefore = JSON.stringify(session.state);

        db.faults.at = stage;
        db.faults.kind = kind;
        await assert.rejects(session.as(who, [makeOp()]));
        db.faults.at = null;

        assert.equal(await snapshot(session.docId), dbBefore, `partial state after ${kind} at ${stage}`);
        assert.equal(JSON.stringify(session.state), memoryBefore, 'in-memory state changed');
        casesRun++;
      }
    }

    await session.as(who, [makeOp()]);
    assert.equal(session.state.blocks[blockId].review.status, expectedStatus);
    const { rows } = await db.pool.query('SELECT review_status FROM blocks WHERE id = $1', [blockId]);
    assert.equal(rows[0].review_status, expectedStatus);
  }

  assert.equal(casesRun, 32);
  const verification = await verifyDocument(db.pool, session.docId);
  assert.ok(verification.valid, JSON.stringify(verification.issues));
});

test('NFR-05: of two concurrent lock requests exactly one wins', async () => {
  const session = await newDoc();
  const blockId = session.state.content[0];
  await session.as('own', [{ t: 'text', id: blockId, op: OT.fromDiff('', 'Clause') }]);
  const baseRev = session.rev;

  const results = await Promise.allSettled([
    session.submit({ clientId: 'a', user: users.ed, role: 'editor', baseRev, seq: 1, ops: [{ t: 'review', id: blockId, action: 'submit' }] }),
    session.submit({ clientId: 'b', user: users.own, role: 'owner', baseRev, seq: 1, ops: [{ t: 'review', id: blockId, action: 'submit' }] }),
  ]);
  assert.ok(results.every((r) => r.status === 'fulfilled'));

  const { rows } = await db.pool.query(
    `SELECT count(*)::int AS n FROM review_decisions WHERE block_id = $1 AND action = 'submit'`, [blockId]);
  assert.equal(rows[0].n, 1, 'the second lock request must be dropped');
});

// ---------------------------------------------------------------- NFR-06 / NFR-07: tampering and encryption

async function asSuperuser(fn) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('ALTER TABLE audit_log DISABLE TRIGGER USER');
    await client.query('ALTER TABLE operations DISABLE TRIGGER USER');
    await fn(client);
    await client.query('ALTER TABLE audit_log ENABLE TRIGGER USER');
    await client.query('ALTER TABLE operations ENABLE TRIGGER USER');
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const TAMPERS = {
  'modify an audit entry payload': async (c, d) => {
    await c.query(`UPDATE audit_log SET payload = jsonb_set(payload, '{comment}', '"approved by mistake"') WHERE document_id = $1 AND event_type = 'review_rejected'`, [d.s.docId]);
  },
  'modify an audit entry actor': async (c, d) => {
    await c.query(`UPDATE audit_log SET actor_id = $2 WHERE document_id = $1 AND event_type = 'review_approved'`, [d.s.docId, users.own.id]);
  },
  'modify an audit timestamp': async (c, d) => {
    await c.query(`UPDATE audit_log SET recorded_at = '2020-01-01T00:00:00.000Z' WHERE document_id = $1 AND seq = 5`, [d.s.docId]);
  },
  'delete a middle audit entry': async (c, d) => {
    await c.query('DELETE FROM audit_log WHERE document_id = $1 AND seq = 6', [d.s.docId]);
  },
  'delete the last audit entries (truncate)': async (c, d) => {
    await c.query('DELETE FROM audit_log WHERE document_id = $1 AND seq > (SELECT max(seq) - 2 FROM audit_log WHERE document_id = $1)', [d.s.docId]);
  },
  'reorder two audit entries': async (c, d) => {
    await c.query('UPDATE audit_log SET seq = -1 WHERE document_id = $1 AND seq = 7', [d.s.docId]);
    await c.query('UPDATE audit_log SET seq = 7 WHERE document_id = $1 AND seq = 8', [d.s.docId]);
    await c.query('UPDATE audit_log SET seq = 8 WHERE document_id = $1 AND seq = -1', [d.s.docId]);
  },
  're-chain after an edit (recompute all hashes, no private key)': async (c, d) => {
    await c.query(`UPDATE audit_log SET payload = jsonb_set(payload, '{comment}', '"forged"') WHERE document_id = $1 AND event_type = 'review_rejected'`, [d.s.docId]);
    const { rows } = await c.query('SELECT * FROM audit_log WHERE document_id = $1 ORDER BY seq', [d.s.docId]);
    let previousHash = '0'.repeat(64);
    for (const entry of rows) {
      entry.prev_hash = previousHash;
      entry.entry_hash = hashEntry(entry);
      previousHash = entry.entry_hash;
      await c.query('UPDATE audit_log SET prev_hash = $3, entry_hash = $4 WHERE document_id = $1 AND seq = $2',
        [d.s.docId, entry.seq, entry.prev_hash, entry.entry_hash]);
    }
    await c.query('UPDATE documents SET audit_head = $2 WHERE id = $1', [d.s.docId, previousHash]);
  },
  'insert a forged audit entry': async (c, d) => {
    const { rows } = await c.query('SELECT * FROM audit_log WHERE document_id = $1 ORDER BY seq DESC LIMIT 1', [d.s.docId]);
    const last = rows[0];
    const forged = { ...last, seq: Number(last.seq) + 1, event_type: 'review_approved', payload: { blockId: d.b3 }, prev_hash: last.entry_hash };
    forged.entry_hash = hashEntry(forged);
    await c.query(`INSERT INTO audit_log(document_id, seq, event_type, actor_id, payload, recorded_at, prev_hash, entry_hash, signature, key_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [d.s.docId, forged.seq, forged.event_type, forged.actor_id, forged.payload, forged.recorded_at, forged.prev_hash, forged.entry_hash, last.signature, last.key_id]);
    await c.query('UPDATE documents SET audit_seq = $2, audit_head = $3 WHERE id = $1', [d.s.docId, forged.seq, forged.entry_hash]);
  },
  'delete an edit from the operation log': async (c, d) => {
    await c.query('DELETE FROM operations WHERE document_id = $1 AND revision = 3', [d.s.docId]);
  },
  'replace an edit in the operation log': async (c, d) => {
    const ops = [{ t: 'text', id: 'title', op: OT.fromDiff('', 'Forged Agreement') }];
    await c.query('UPDATE operations SET ops_enc = $3, ops_hash = $4 WHERE document_id = $1 AND revision = $2',
      [d.s.docId, 1, encrypt(JSON.stringify(ops), `ops:${d.s.docId}:1`), sha256(canonical(ops))]);
  },
  'flip a bit in encrypted block text': async (c, d) => {
    const { rows } = await c.query('SELECT text_enc FROM blocks WHERE id = $1', [d.first]);
    const raw = Buffer.from(rows[0].text_enc.slice(3), 'base64');
    raw[raw.length - 1] ^= 1;
    await c.query('UPDATE blocks SET text_enc = $2 WHERE id = $1', [d.first, 'v1.' + raw.toString('base64')]);
  },
  'swap ciphertexts between two blocks': async (c, d) => {
    const { rows } = await c.query('SELECT id, text_enc FROM blocks WHERE id = ANY($1)', [[d.first, d.b3]]);
    await c.query('UPDATE blocks SET text_enc = $2 WHERE id = $1', [rows[0].id, rows[1].text_enc]);
  },
  'rewrite approved text (attacker holds the data key)': async (c, d) => {
    await c.query('UPDATE blocks SET text_enc = $2 WHERE id = $1', [d.b2, encrypt('Fees are payable within 300 days.', `block:${d.b2}`)]);
  },
  'mark a rejected block as approved in the blocks table': async (c, d) => {
    await c.query(`UPDATE blocks SET review_status = 'approved' WHERE id = $1`, [d.b3]);
  },
  'change the document title directly': async (c, d) => {
    await c.query(`UPDATE documents SET title = 'Other Agreement' WHERE id = $1`, [d.s.docId]);
  },
  'reorder blocks directly': async (c, d) => {
    await c.query('UPDATE documents SET content = (SELECT array_agg(x ORDER BY n DESC) FROM unnest(content) WITH ORDINALITY AS u(x, n)) WHERE id = $1', [d.s.docId]);
  },
};

test('NFR-06: verification detects every injected tampering', async () => {
  const clean = await populatedDoc();
  const cleanResult = await verifyDocument(db.pool, clean.s.docId);
  assert.ok(cleanResult.valid, 'untampered document must verify: ' + JSON.stringify(cleanResult.issues));

  let detected = 0;
  for (const [name, tamper] of Object.entries(TAMPERS)) {
    const doc = await populatedDoc();
    await asSuperuser((client) => tamper(client, doc));
    const result = await verifyDocument(db.pool, doc.s.docId);
    assert.equal(result.valid, false, `not detected: ${name}`);
    detected++;
  }
  assert.equal(detected, Object.keys(TAMPERS).length);
});

test('NFR-07: block text and edit log are encrypted at rest', async () => {
  const { s: session, b2 } = await populatedDoc();

  const { rows } = await db.pool.query('SELECT text, text_enc FROM blocks WHERE id = $1', [b2]);
  assert.equal(rows[0].text, '');
  assert.match(rows[0].text_enc, /^v1\./);
  assert.equal(decrypt(rows[0].text_enc, `block:${b2}`), session.state.blocks[b2].text);
  assert.throws(() => decrypt(rows[0].text_enc, 'block:other-id'), 'ciphertext must be bound to its block');

  const { rows: opRows } = await db.pool.query('SELECT ops, ops_enc FROM operations WHERE document_id = $1', [session.docId]);
  assert.ok(opRows.every((row) => row.ops === null && row.ops_enc.startsWith('v1.')));

  const everything = JSON.stringify(await db.pool.query('SELECT * FROM blocks WHERE document_id = $1', [session.docId]).then((r) => r.rows));
  assert.ok(!everything.includes('payable within 30 days'), 'plaintext must not appear in the blocks table');
});

test('FR-06: any revision can be rebuilt; the head matches the live state', async () => {
  const { s: session } = await populatedDoc();

  const head = await db.stateAt(session.docId, session.rev);
  assert.deepEqual(visibleBlocks(head.state).map((b) => b.text), visibleBlocks(session.state).map((b) => b.text));

  const atRev1 = await db.stateAt(session.docId, 1);
  assert.equal(atRev1.state.title, 'Service Agreement');
  assert.equal(visibleBlocks(atRev1.state)[0].text, '');
});

after(async () => {
  await db.pool.query(`UPDATE documents SET archived = true WHERE created_by = $1`, [users.own.id]);
  await db.pool.end();
});
