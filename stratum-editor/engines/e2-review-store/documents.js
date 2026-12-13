// E2: documents, members and loading document state.
import { pool, tx, UserError } from './pool.js';
import { upsertBlock } from './persist.js';
import { appendAudit } from '../e4-crypto-audit/audit-chain.js';
import { decrypt, sha256, canonical } from '../e4-crypto-audit/crypto.js';
import { newBlock, ROLES } from '../e1-concurrent-edit/document-model.js';

// ---------------------------------------------------------------- Documents and members

export async function listDocuments(userId) {
  const { rows } = await pool.query(
    `SELECT d.id, d.title, d.revision, d.created_at, d.updated_at, m.role,
            count(b.id) FILTER (WHERE b.review_status = 'under_review')::int AS in_review,
            count(b.id) FILTER (WHERE b.review_status = 'approved')::int AS approved,
            count(b.id) FILTER (WHERE b.type <> 'divider')::int AS blocks
       FROM documents d JOIN document_members m ON m.document_id = d.id AND m.user_id = $1
       LEFT JOIN blocks b ON b.document_id = d.id AND NOT b.deleted
      WHERE NOT d.archived GROUP BY d.id, m.role ORDER BY d.updated_at DESC`,
    [userId]);

  for (const row of rows) {
    if (row.in_review) row.status = 'review';
    else if (row.blocks && row.approved === row.blocks) row.status = 'approved';
    else row.status = 'draft';
  }
  return rows;
}

export async function getRole(docId, userId) {
  const { rows } = await pool.query(
    `SELECT m.role FROM document_members m JOIN documents d ON d.id = m.document_id
      WHERE m.document_id = $1 AND m.user_id = $2 AND NOT d.archived`,
    [docId, userId]);
  return rows[0]?.role || null;
}

export async function createDocument({ user, firstBlockId }) {
  const initial = {
    title: '',
    content: [firstBlockId],
    blocks: { [firstBlockId]: newBlock(firstBlockId) },
  };

  return tx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO documents(title, content, initial_state, created_by) VALUES ('', ARRAY[$1]::uuid[], $2, $3)
       RETURNING id, title, revision, created_at`,
      [firstBlockId, JSON.stringify(initial), user.id]);
    const doc = rows[0];

    await client.query('SELECT 1 FROM documents WHERE id = $1 FOR UPDATE', [doc.id]);
    await upsertBlock(client, doc.id, initial.blocks[firstBlockId], user.id);
    await client.query(
      `INSERT INTO document_members(document_id, user_id, role, added_by) VALUES ($1, $2, 'owner', $2)`,
      [doc.id, user.id]);

    await appendAudit(client, doc.id, 'document_created', user.id, {
      createdBy: user.username,
      initialStateHash: sha256(canonical(initial)),
    });
    await appendAudit(client, doc.id, 'member_added', user.id, { userId: user.id, username: user.username, role: 'owner' });

    return { ...doc, role: 'owner' };
  });
}

export async function archiveDocument(docId, user) {
  return tx(async (client) => {
    await client.query('SELECT 1 FROM documents WHERE id = $1 FOR UPDATE', [docId]);
    await client.query('UPDATE documents SET archived = true, updated_at = now() WHERE id = $1', [docId]);
    await appendAudit(client, docId, 'document_archived', user.id, { by: user.username });
  });
}

export async function listMembers(docId) {
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.color, m.role, m.added_at FROM document_members m
       JOIN users u ON u.id = m.user_id WHERE m.document_id = $1 ORDER BY m.added_at`,
    [docId]);
  return rows;
}

export async function setMember(docId, actor, username, role) {
  if (role !== null && !ROLES.includes(role)) throw new UserError('Unknown role');

  return tx(async (client) => {
    await client.query('SELECT 1 FROM documents WHERE id = $1 FOR UPDATE', [docId]);

    const { rows: users } = await client.query(
      'SELECT id, username FROM users WHERE username = $1',
      [String(username).trim().toLowerCase()]);
    if (!users.length) throw new UserError(`No user named "${username}" — they must register first`);
    const target = users[0];

    const { rows: current } = await client.query(
      'SELECT role FROM document_members WHERE document_id = $1 AND user_id = $2',
      [docId, target.id]);
    const previousRole = current[0]?.role || null;

    if (previousRole === role) return { userId: target.id, role };

    // a document must keep at least one owner
    if (previousRole === 'owner' && role !== 'owner') {
      const { rows: owners } = await client.query(
        `SELECT count(*)::int AS n FROM document_members WHERE document_id = $1 AND role = 'owner'`,
        [docId]);
      if (owners[0].n <= 1) throw new UserError('A document must keep at least one owner');
    }

    if (role === null) {
      if (!previousRole) throw new UserError('Not a member');
      await client.query('DELETE FROM document_members WHERE document_id = $1 AND user_id = $2', [docId, target.id]);
      await appendAudit(client, docId, 'member_removed', actor.id, {
        userId: target.id, username: target.username, previousRole,
      });
    } else if (!previousRole) {
      await client.query(
        'INSERT INTO document_members(document_id, user_id, role, added_by) VALUES ($1, $2, $3, $4)',
        [docId, target.id, role, actor.id]);
      await appendAudit(client, docId, 'member_added', actor.id, {
        userId: target.id, username: target.username, role,
      });
    } else {
      await client.query(
        'UPDATE document_members SET role = $3 WHERE document_id = $1 AND user_id = $2',
        [docId, target.id, role]);
      await appendAudit(client, docId, 'member_role_changed', actor.id, {
        userId: target.id, username: target.username, from: previousRole, to: role,
      });
    }
    return { userId: target.id, role };
  });
}

// ---------------------------------------------------------------- Loading

function blockText(row) {
  return row.text_enc ? decrypt(row.text_enc, `block:${row.id}`) : row.text;
}

export function decodeOps(row, docId) {
  return row.ops_enc ? JSON.parse(decrypt(row.ops_enc, `ops:${docId}:${row.revision}`)) : row.ops;
}

export async function loadDocument(id) {
  const { rows: docs } = await pool.query(
    'SELECT id, title, content, revision FROM documents WHERE id = $1 AND NOT archived', [id]);
  if (!docs.length) return null;
  const doc = docs[0];

  const { rows: blockRows } = await pool.query(
    'SELECT id, type, text, text_enc, props, deleted, review_meta FROM blocks WHERE document_id = $1', [id]);

  const state = { title: doc.title, content: doc.content, blocks: {} };
  for (const row of blockRows) {
    state.blocks[row.id] = {
      id: row.id,
      type: row.type,
      text: blockText(row),
      props: row.props,
      deleted: row.deleted,
      review: row.review_meta,
    };
  }
  state.content = state.content.filter((blockId) => state.blocks[blockId]);
  return { state, rev: Number(doc.revision) };
}

export async function loadOps(docId, fromRev, toRev) {
  const { rows } = await pool.query(
    `SELECT revision, client_id, client_seq, user_id, ops, ops_enc, created_at FROM operations
      WHERE document_id = $1 AND revision > $2 AND revision <= $3 ORDER BY revision`,
    [docId, fromRev, toRev]);

  return rows.map((row) => ({
    rev: Number(row.revision),
    clientId: row.client_id,
    seq: row.client_seq,
    userId: row.user_id,
    ops: decodeOps(row, docId),
    at: row.created_at,
  }));
}
