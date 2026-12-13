// One DocSession per open document. It orders batches, transforms them against concurrent
// revisions, checks roles and locks, and only commits once persist() has succeeded.

import { cloneState, applyOp, validateOp, authorizeOp, transformOps } from './document-model.js';
import { contentHash } from '../e4-crypto-audit/crypto.js';

export class DocSession {
  constructor({ docId, state, rev, persist = async () => {}, loadOps = async () => [] }) {
    this.docId = docId;
    this.state = state;
    this.rev = rev;
    this.persist = persist;
    this.loadOps = loadOps;
    this.log = [];
    this.logStart = rev;
    this.lastSeq = new Map();
    this.queue = Promise.resolve();
    this.clients = new Set();
  }

  // Promise queue = per-document mutex: one batch at a time.
  run(fn) {
    const result = this.queue.then(fn);
    this.queue = result.catch(() => {});
    return result;
  }

  async entriesSince(rev) {
    if (rev >= this.logStart) return this.log.slice(rev - this.logStart);
    const older = await this.loadOps(rev, this.logStart);
    return [...older, ...this.log];
  }

  submit({ clientId, user, role, baseRev, seq, ops }) {
    return this.run(async () => {
      if (!Array.isArray(ops) || ops.length === 0 || ops.length > 500) throw new Error('bad batch');
      if (!Number.isInteger(baseRev) || baseRev < 0 || baseRev > this.rev) throw new Error(`bad baseRev ${baseRev}`);

      // resent after a reconnect
      if ((this.lastSeq.get(clientId) ?? 0) >= seq) return { duplicate: true };

      const concurrent = await this.entriesSince(baseRev);
      for (const entry of concurrent) {
        if (entry.clientId === clientId && entry.seq === seq) return { duplicate: true };
      }

      let myOps = ops;
      for (const entry of concurrent) {
        [myOps] = transformOps(myOps, entry.ops);
      }

      const now = new Date().toISOString();
      const nextState = cloneState(this.state);
      const applied = [];

      for (let op of myOps) {
        validateOp(nextState, op);

        if (op.t === 'review') {
          // review ops are stamped server-side (who, when, content hash)
          const block = nextState.blocks[op.id];
          const stamp = { by: user.id, byName: user.name, at: now };
          if (op.action === 'submit') {
            op = { t: 'review', id: op.id, action: 'submit', hash: contentHash(block.text), ...stamp };
          } else if (op.action === 'reopen') {
            op = { t: 'review', id: op.id, action: 'reopen', hash: block.review.hash, ...stamp };
          } else {
            op = {
              t: 'review',
              id: op.id,
              action: op.action,
              hash: op.hash,
              comment: op.action === 'reject' ? String(op.comment || '').slice(0, 500) : undefined,
              ...stamp,
            };
          }
          if (op.comment === undefined) delete op.comment;
        }

        authorizeOp(nextState, op, role);

        if (op.t === 'review' && (op.action === 'approve' || op.action === 'reject')) {
          if (contentHash(nextState.blocks[op.id].text) !== op.hash) {
            throw new Error('locked content changed unexpectedly');
          }
        }

        applyOp(nextState, op);
        applied.push(op);
      }

      const entry = { rev: this.rev + 1, clientId, seq, userId: user.id, ops: applied, at: now };

      // nothing in memory changes unless persist succeeds
      await this.persist(entry, nextState, this.state);

      this.state = nextState;
      this.rev = entry.rev;
      this.log.push(entry);
      this.lastSeq.set(clientId, seq);
      return entry;
    });
  }
}
