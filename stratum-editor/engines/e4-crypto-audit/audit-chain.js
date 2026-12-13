// E4: hash-chained, Ed25519-signed audit log.
//   entry_hash = SHA-256(canonical entry including prev_hash)
//   signature  = Ed25519(entry_hash)
// Appends run inside the caller's transaction while it holds the document row lock,
// so two appends to one chain never interleave.
import { sha256, canonical, sign, verifySignature, signingKeys, decrypt, contentHash } from './crypto.js';
import { cloneState, applyOps } from '../e1-concurrent-edit/document-model.js';

export const GENESIS = '0'.repeat(64);

export function hashEntry(entry) {
  return sha256(canonical({
    document_id: entry.document_id,
    seq: Number(entry.seq),
    event_type: entry.event_type,
    actor_id: entry.actor_id ?? null,
    payload: entry.payload,
    recorded_at: entry.recorded_at,
    prev_hash: entry.prev_hash,
  }));
}

export const opsHash = (ops) => sha256(canonical(ops));

export async function appendAudit(client, docId, eventType, actorId, payload) {
  const { rows } = await client.query(
    'SELECT seq, entry_hash FROM audit_log WHERE document_id = $1 ORDER BY seq DESC LIMIT 1', [docId]);
  const previous = rows[0];

  const entry = {
    document_id: docId,
    seq: previous ? Number(previous.seq) + 1 : 1,
    event_type: eventType,
    actor_id: actorId ?? null,
    payload,
    recorded_at: new Date().toISOString(),
    prev_hash: previous ? previous.entry_hash : GENESIS,
  };
  entry.entry_hash = hashEntry(entry);
  entry.signature = sign(entry.entry_hash);

  await client.query(
    `INSERT INTO audit_log(document_id, seq, event_type, actor_id, payload, recorded_at, prev_hash, entry_hash, signature, key_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [docId, entry.seq, eventType, entry.actor_id, JSON.stringify(payload), entry.recorded_at,
     entry.prev_hash, entry.entry_hash, entry.signature, signingKeys().keyId]);

  // chain head on the document row, so truncating the chain is detectable
  await client.query('UPDATE documents SET audit_seq = $2, audit_head = $3 WHERE id = $1', [docId, entry.seq, entry.entry_hash]);
  return entry;
}

function decodeOps(row, docId) {
  return row.ops_enc ? JSON.parse(decrypt(row.ops_enc, `ops:${docId}:${row.revision}`)) : row.ops;
}

export async function verifyDocument(pool, docId) {
  const checks = [];
  const issues = [];
  const fail = (check, message) => { issues.push({ check, message }); };

  const { rows: docs } = await pool.query(
    'SELECT id, title, content, revision, initial_state, audit_seq, audit_head FROM documents WHERE id = $1', [docId]);
  if (!docs.length) throw new Error('document not found');
  const doc = docs[0];

  const { rows: entries } = await pool.query(
    'SELECT * FROM audit_log WHERE document_id = $1 ORDER BY seq', [docId]);

  // 1. hash chain: order, links, entry hashes
  let previousHash = GENESIS;
  let expectedSeq = 1;
  let chainOk = true;

  for (const entry of entries) {
    const seq = Number(entry.seq);

    if (seq !== expectedSeq) {
      chainOk = false;
      if (seq > expectedSeq) {
        const range = seq - 1 > expectedSeq ? `${expectedSeq}–${seq - 1}` : `${expectedSeq}`;
        fail('chain', `entries ${range} are missing (deleted) before seq ${seq}`);
      } else {
        fail('chain', `seq ${seq} appears out of order`);
      }
    }
    if (entry.prev_hash !== previousHash) {
      chainOk = false;
      fail('chain', `seq ${seq}: previous-hash link is broken (entry deleted, inserted or re-ordered)`);
    }
    if (hashEntry(entry) !== entry.entry_hash) {
      chainOk = false;
      fail('chain', `seq ${seq}: content was modified after it was recorded (hash mismatch)`);
    }
    previousHash = entry.entry_hash;
    expectedSeq = seq + 1;
  }

  if (entries.length) {
    const lastSeq = Number(entries[entries.length - 1].seq);
    if (Number(doc.audit_seq) !== lastSeq || doc.audit_head !== previousHash) {
      chainOk = false;
      fail('chain', `chain head does not match the document's recorded head (seq ${doc.audit_seq}) — trailing entries were removed or altered`);
    }
  }
  if (!entries.length) {
    chainOk = false;
    fail('chain', 'no audit entries found');
  }
  checks.push({ name: 'Hash chain (SHA-256) is complete and in order', ok: chainOk });

  // 2. signatures
  let signaturesOk = true;
  for (const entry of entries) {
    if (!verifySignature(hashEntry(entry), entry.signature)) {
      signaturesOk = false;
      fail('signature', `seq ${entry.seq}: Ed25519 signature is invalid`);
    }
  }
  checks.push({ name: 'Every entry carries a valid Ed25519 signature', ok: signaturesOk && entries.length > 0 });

  // 3. edit log <-> audit chain
  const { rows: opRows } = await pool.query(
    'SELECT revision, ops, ops_enc, ops_hash FROM operations WHERE document_id = $1 ORDER BY revision', [docId]);

  const signedEdits = new Map();
  for (const entry of entries) {
    if (entry.event_type === 'edit') signedEdits.set(Number(entry.payload.revision), entry.payload.opsHash);
  }

  let editLogOk = true;
  const decodedRevisions = [];
  let expectedRev = 1;

  for (const row of opRows) {
    const rev = Number(row.revision);
    if (rev !== expectedRev) {
      editLogOk = false;
      fail('edit-log', `edit revision(s) ${expectedRev}…${rev - 1} are missing from the edit log`);
    }
    expectedRev = rev + 1;

    let ops;
    try {
      ops = decodeOps(row, docId);
    } catch {
      editLogOk = false;
      fail('edit-log', `revision ${rev}: ciphertext failed authentication (AES-GCM)`);
      continue;
    }
    decodedRevisions.push({ rev, ops });

    const hash = opsHash(ops);
    if (hash !== row.ops_hash) {
      editLogOk = false;
      fail('edit-log', `revision ${rev}: stored edit does not match its hash`);
    }
    if (!signedEdits.has(rev)) {
      editLogOk = false;
      fail('edit-log', `revision ${rev} has no signed audit entry`);
    } else if (signedEdits.get(rev) !== hash) {
      editLogOk = false;
      fail('edit-log', `revision ${rev}: edit differs from the signed audit record`);
    }
  }

  for (const rev of signedEdits.keys()) {
    if (!opRows.some((row) => Number(row.revision) === rev)) {
      editLogOk = false;
      fail('edit-log', `signed revision ${rev} is missing from the edit log`);
    }
  }
  if (Number(doc.revision) !== opRows.length) {
    editLogOk = false;
    fail('edit-log', `document revision ${doc.revision} but ${opRows.length} edits logged`);
  }
  checks.push({ name: 'Edit log matches the signed audit records', ok: editLogOk });

  // 4. replay the signed history and compare with the stored document
  let contentOk = true;
  try {
    const replayed = cloneState(doc.initial_state);
    for (const { ops } of decodedRevisions) applyOps(replayed, ops);

    const { rows: blockRows } = await pool.query(
      'SELECT id, type, text, text_enc, deleted, review_status, review_hash FROM blocks WHERE document_id = $1', [docId]);

    if (replayed.title !== doc.title) {
      contentOk = false;
      fail('content', 'document title differs from the signed history');
    }
    if (JSON.stringify(replayed.content) !== JSON.stringify(doc.content)) {
      contentOk = false;
      fail('content', 'block order differs from the signed history');
    }

    const storedById = new Map(blockRows.map((row) => [row.id, row]));

    for (const id of Object.keys(replayed.blocks)) {
      const expected = replayed.blocks[id];
      const stored = storedById.get(id);
      const shortId = id.slice(0, 8);

      if (!stored) {
        contentOk = false;
        fail('content', `block ${shortId} is missing`);
        continue;
      }

      let text;
      try {
        text = stored.text_enc ? decrypt(stored.text_enc, `block:${id}`) : stored.text;
      } catch {
        contentOk = false;
        fail('content', `block ${shortId}: ciphertext failed authentication (AES-GCM)`);
        continue;
      }

      if (text !== expected.text) {
        contentOk = false;
        fail('content', `block ${shortId}: text was changed outside the editor`);
      }
      if (stored.type !== expected.type || stored.deleted !== expected.deleted) {
        contentOk = false;
        fail('content', `block ${shortId}: type/deletion differs from history`);
      }
      if (stored.review_status !== expected.review.status || (expected.review.hash ?? null) !== (stored.review_hash ?? null)) {
        contentOk = false;
        fail('content', `block ${shortId}: review state differs from the signed decisions`);
      }
      const isLockedOrApproved = expected.review.status === 'approved' || expected.review.status === 'under_review';
      if (isLockedOrApproved && contentHash(text) !== expected.review.hash) {
        contentOk = false;
        fail('content', `block ${shortId}: locked/approved content no longer matches its review hash`);
      }
    }

    for (const id of storedById.keys()) {
      if (!replayed.blocks[id]) {
        contentOk = false;
        fail('content', `block ${id.slice(0, 8)} is not in the signed history`);
      }
    }
  } catch (err) {
    contentOk = false;
    fail('content', `history replay failed: ${err.message}`);
  }
  checks.push({ name: 'Stored content equals the replay of the signed history', ok: contentOk });

  const { publicPem, keyId } = signingKeys();
  return {
    documentId: docId,
    valid: issues.length === 0,
    verifiedAt: new Date().toISOString(),
    entries: entries.length,
    revision: Number(doc.revision),
    headHash: previousHash,
    keyId,
    publicKey: publicPem,
    checks,
    issues,
  };
}
