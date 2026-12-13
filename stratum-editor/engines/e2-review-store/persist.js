// E2: persist one committed batch in a single transaction.
import { tx, maybeFail } from './pool.js';
import { appendAudit, opsHash } from '../e4-crypto-audit/audit-chain.js';
import { ENCRYPT_AT_REST, encrypt, contentHash } from '../e4-crypto-audit/crypto.js';

const REVIEW_EVENTS = {
  submit: 'review_submitted',
  approve: 'review_approved',
  reject: 'review_rejected',
  reopen: 'review_reopened',
};

export async function upsertBlock(client, docId, block, userId) {
  const review = block.review || { status: 'draft' };
  const locked = review.status === 'under_review' || review.status === 'approved';

  const { rows } = await client.query(
    `INSERT INTO blocks(id, document_id, type, text, text_enc, props, deleted, review_status, review_hash,
                        locked_by, locked_at, review_meta, created_by, last_edited_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13)
     ON CONFLICT (id) DO UPDATE SET type = EXCLUDED.type, text = EXCLUDED.text, text_enc = EXCLUDED.text_enc,
       props = EXCLUDED.props, deleted = EXCLUDED.deleted, review_status = EXCLUDED.review_status,
       review_hash = EXCLUDED.review_hash, locked_by = EXCLUDED.locked_by, locked_at = EXCLUDED.locked_at,
       review_meta = EXCLUDED.review_meta, last_edited_by = EXCLUDED.last_edited_by,
       version = blocks.version + 1, updated_at = now()
     RETURNING version`,
    [
      block.id,
      docId,
      block.type,
      ENCRYPT_AT_REST ? '' : block.text,
      ENCRYPT_AT_REST ? encrypt(block.text, `block:${block.id}`) : null,
      JSON.stringify(block.props),
      block.deleted,
      review.status,
      review.hash ?? null,
      locked ? review.by ?? null : null,
      locked ? review.at ?? null : null,
      JSON.stringify(review),
      userId,
    ]);
  return rows[0].version;
}

export async function persistBatch(docId, entry, nextState) {
  const touchedBlockIds = [...new Set(entry.ops.filter((op) => op.id && op.id !== 'title').map((op) => op.id))];
  const hash = opsHash(entry.ops);

  await tx(async (client) => {
    // row lock + optimistic revision check: serialises writers of this document
    const update = await client.query(
      `UPDATE documents SET revision = $2, title = $3, content = $4::uuid[], updated_at = now()
        WHERE id = $1 AND revision = $5 AND NOT archived`,
      [docId, entry.rev, nextState.title, nextState.content, entry.rev - 1]);
    if (update.rowCount !== 1) throw new Error('revision conflict while persisting');
    await maybeFail('after_document', client);

    const opsJson = JSON.stringify(entry.ops);
    await client.query(
      `INSERT INTO operations(document_id, revision, client_id, client_seq, user_id, ops, ops_enc, ops_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        docId, entry.rev, entry.clientId, entry.seq, entry.userId,
        ENCRYPT_AT_REST ? null : opsJson,
        ENCRYPT_AT_REST ? encrypt(opsJson, `ops:${docId}:${entry.rev}`) : null,
        hash,
      ]);
    await maybeFail('after_operations', client);

    for (const blockId of touchedBlockIds) {
      const block = nextState.blocks[blockId];
      const version = await upsertBlock(client, docId, block, entry.userId);
      await client.query(
        `INSERT INTO block_versions(block_id, document_id, revision, version, actor_id, type, review_status, deleted, content_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [blockId, docId, entry.rev, version, entry.userId, block.type, block.review.status, block.deleted, contentHash(block.text)]);
    }
    await maybeFail('after_blocks', client);

    await appendAudit(client, docId, 'edit', entry.userId, { revision: entry.rev, opsHash: hash, blocks: touchedBlockIds });

    for (const op of entry.ops) {
      if (op.t !== 'review') continue;
      await client.query(
        `INSERT INTO review_decisions(document_id, block_id, revision, action, actor_id, content_hash, comment)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [docId, op.id, entry.rev, op.action, entry.userId, op.hash, op.comment ?? null]);
      await appendAudit(client, docId, REVIEW_EVENTS[op.action], entry.userId, {
        revision: entry.rev, blockId: op.id, contentHash: op.hash, comment: op.comment,
      });
    }

    for (const op of entry.ops) {
      if (op.t === 'mark' && op.kind === 'restore') {
        await appendAudit(client, docId, 'version_restored', entry.userId, { revision: entry.rev, restoredTo: op.rev });
      }
    }

    await maybeFail('before_commit', client);
  });
}
