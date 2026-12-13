// E2: history, milestones, named versions and snapshots.
import { pool, tx, UserError } from './pool.js';
import { loadOps, decodeOps } from './documents.js';
import { appendAudit } from '../e4-crypto-audit/audit-chain.js';
import { cloneState, applyOps } from '../e1-concurrent-edit/document-model.js';
import { wordDelta } from '../e1-concurrent-edit/word-diff.js';

// ---------------------------------------------------------------- Raw history and named versions

export async function history(docId, limit = 200) {
  const { rows } = await pool.query(
    `SELECT o.revision, o.ops, o.ops_enc, o.created_at, u.name AS user_name, u.color
       FROM operations o LEFT JOIN users u ON u.id = o.user_id
      WHERE o.document_id = $1 ORDER BY o.revision DESC LIMIT $2`,
    [docId, limit]);

  return rows.map((row) => ({
    revision: Number(row.revision),
    ops: decodeOps(row, docId),
    created_at: row.created_at,
    user_name: row.user_name,
    color: row.color,
  }));
}

export async function versionNames(docId) {
  const { rows } = await pool.query(
    `SELECT v.revision, v.name, v.created_at, u.name AS user_name FROM document_version_names v
       LEFT JOIN users u ON u.id = v.user_id WHERE v.document_id = $1 ORDER BY v.revision DESC`,
    [docId]);
  return rows.map((row) => ({ ...row, revision: Number(row.revision) }));
}

export async function nameVersion(docId, user, revision, name) {
  name = String(name ?? '').trim().slice(0, 80);

  return tx(async (client) => {
    const { rows } = await client.query('SELECT revision FROM documents WHERE id = $1 FOR UPDATE', [docId]);
    if (!rows.length) throw new UserError('Document not found', 404);
    const latest = Number(rows[0].revision);
    if (!Number.isInteger(revision) || revision < 0 || revision > latest) throw new UserError('No such revision');

    if (name) {
      await client.query(
        `INSERT INTO document_version_names(document_id, revision, name, user_id) VALUES ($1, $2, $3, $4)
         ON CONFLICT (document_id, revision) DO UPDATE SET name = EXCLUDED.name, user_id = EXCLUDED.user_id, created_at = now()`,
        [docId, revision, name, user.id]);
    } else {
      await client.query('DELETE FROM document_version_names WHERE document_id = $1 AND revision = $2', [docId, revision]);
    }

    await appendAudit(client, docId, name ? 'version_named' : 'version_name_removed', user.id, {
      revision,
      name: name || undefined,
    });
  });
}

// ---------------------------------------------------------------- Milestones (the grouped history shown in the side panel)

// inactivity gap that starts a new milestone
const MILESTONE_GAP_MS = 10 * 60 * 1000;

const REVIEW_LABEL = {
  submit: 'Submitted for review',
  approve: 'Approved',
  reject: 'Requested changes',
  reopen: 'Reopened',
};

// Replays the history once and groups revisions into milestones: consecutive revisions
// by the same author with no gap over 10 minutes. A named version ends a milestone.
export async function historyMilestones(docId) {
  const { rows: docs } = await pool.query('SELECT initial_state, revision FROM documents WHERE id = $1', [docId]);
  if (!docs.length) return null;
  const latestRev = Number(docs[0].revision);
  const entries = await loadOps(docId, 0, latestRev);

  const { rows: people } = await pool.query(
    `SELECT DISTINCT u.id, u.name, u.username, u.color FROM operations o JOIN users u ON u.id = o.user_id WHERE o.document_id = $1`,
    [docId]);
  const userById = new Map(people.map((u) => [u.id, u]));

  const names = await versionNames(docId);
  const nameAtRev = new Map(names.map((n) => [n.revision, n.name]));

  const state = cloneState(docs[0].initial_state);
  const textOf = (id) => {
    if (id === 'title') return state.title;
    const block = state.blocks[id];
    return block && !block.deleted ? block.text : '';
  };

  const milestones = [];
  let current = null;

  const closeMilestone = () => {
    if (!current) return;
    let wordsAdded = 0;
    let wordsRemoved = 0;
    for (const [id, textBefore] of current.before) {
      const delta = wordDelta(textBefore, textOf(id));
      wordsAdded += delta.added;
      wordsRemoved += delta.removed;
    }
    current.wordsAdded = wordsAdded;
    current.wordsRemoved = wordsRemoved;
    current.blocksChanged = [...current.before.keys()].filter((id) => id !== 'title').length;
    current.titleChanged = current.before.has('title');
    delete current.before;
    milestones.push(current);
    current = null;
  };

  for (const entry of entries) {
    const timeMs = new Date(entry.at).getTime();

    const needsNewMilestone =
      !current ||
      current.userId !== entry.userId ||
      timeMs - current.endMs > MILESTONE_GAP_MS ||
      nameAtRev.has(current.toRev);

    if (needsNewMilestone) {
      closeMilestone();
      const author = userById.get(entry.userId) || {};
      current = {
        userId: entry.userId,
        userName: author.name || 'Unknown',
        username: author.username,
        color: author.color || '#888',
        fromRev: entry.rev,
        toRev: entry.rev,
        startAt: entry.at,
        endAt: entry.at,
        startMs: timeMs,
        endMs: timeMs,
        before: new Map(),
        events: [],
        added: 0,
        deleted: 0,
        restoredTo: null,
        revisions: [],
      };
    }

    const revInfo = {
      revision: entry.rev,
      at: entry.at,
      chars: 0,
      removedChars: 0,
      inserted: 0,
      deleted: 0,
      moved: 0,
      formatted: 0,
      review: [],
      restoredTo: null,
    };

    for (const op of entry.ops) {
      if (op.id && !current.before.has(op.id) && op.t !== 'review' && op.t !== 'move') {
        current.before.set(op.id, textOf(op.id));
      }

      if (op.t === 'text') {
        for (const component of op.op) {
          if (typeof component === 'string') revInfo.chars += component.length;
          else if (component < 0) revInfo.removedChars -= component;
        }
      } else if (op.t === 'insert') revInfo.inserted++;
      else if (op.t === 'delete') revInfo.deleted++;
      else if (op.t === 'move') revInfo.moved++;
      else if (op.t === 'set') revInfo.formatted++;
      else if (op.t === 'review') revInfo.review.push(op.action);
      else if (op.t === 'mark' && op.kind === 'restore') revInfo.restoredTo = op.rev;
    }

    applyOps(state, entry.ops);

    current.toRev = entry.rev;
    current.endAt = entry.at;
    current.endMs = timeMs;
    current.added += revInfo.inserted;
    current.deleted += revInfo.deleted;
    for (const action of revInfo.review) current.events.push(REVIEW_LABEL[action]);
    if (revInfo.restoredTo !== null) current.restoredTo = revInfo.restoredTo;
    revInfo.name = nameAtRev.get(entry.rev) || null;
    current.revisions.push(revInfo);
  }
  closeMilestone();

  for (const milestone of milestones) {
    milestone.events = [...new Set(milestone.events)];
    milestone.names = milestone.revisions
      .filter((r) => r.name)
      .map((r) => ({ revision: r.revision, name: r.name }));
    milestone.revisions.reverse();
    delete milestone.startMs;
    delete milestone.endMs;
  }
  milestones.reverse();

  const created = { revision: 0, name: nameAtRev.get(0) || null };
  return { revision: latestRev, milestones, names, created };
}

// ---------------------------------------------------------------- Snapshots and other listings

export async function stateAt(docId, rev) {
  const { rows } = await pool.query('SELECT initial_state, revision FROM documents WHERE id = $1', [docId]);
  if (!rows.length) return null;
  const targetRev = Math.max(0, Math.min(rev, Number(rows[0].revision)));
  const state = cloneState(rows[0].initial_state);
  for (const entry of await loadOps(docId, 0, targetRev)) applyOps(state, entry.ops);
  return { state, rev: targetRev };
}

export async function blockVersions(docId, blockId) {
  const { rows } = await pool.query(
    `SELECT v.version, v.revision, v.type, v.review_status, v.deleted, v.content_hash, v.created_at, u.name AS actor
       FROM block_versions v LEFT JOIN users u ON u.id = v.actor_id
      WHERE v.document_id = $1 AND v.block_id = $2 ORDER BY v.version`,
    [docId, blockId]);
  return rows;
}

export async function reviewDecisions(docId) {
  const { rows } = await pool.query(
    `SELECT r.id, r.block_id, r.revision, r.action, r.content_hash, r.comment, r.created_at, u.name AS actor
       FROM review_decisions r JOIN users u ON u.id = r.actor_id WHERE r.document_id = $1 ORDER BY r.id`,
    [docId]);
  return rows;
}

export async function auditEntries(docId) {
  const { rows } = await pool.query(
    `SELECT a.seq, a.event_type, a.actor_id, u.name AS actor, u.username, a.payload, a.recorded_at, a.prev_hash, a.entry_hash, a.signature, a.key_id
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id WHERE a.document_id = $1 ORDER BY a.seq`,
    [docId]);
  return rows.map((row) => ({ ...row, seq: Number(row.seq) }));
}
