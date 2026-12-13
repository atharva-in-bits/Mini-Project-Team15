// E1: client-side sync (optimistic edits, debounced batches, rebase).
import * as OT from './ot.js';
import { emptyState, cloneState, applyOps, transformOps, compactOps } from './document-model.js';

// confirmed : state at server revision `rev`
// sent      : the one batch in flight, already rebased up to `rev`
// pending   : local ops not sent yet
// view      : confirmed + sent + pending (what the user sees)
export class SyncClient {
  // flushDelay: 0 = send every op immediately (tests), otherwise a debounce window in ms.
  // maxWait caps how long continuous typing can stay unsent.
  constructor({ clientId, send, onChange, flushDelay = 0, maxWait = 2000 }) {
    this.clientId = clientId;
    this.send = send;
    this.onChange = onChange || (() => {});
    this.flushDelay = flushDelay;
    this.maxWait = maxWait;
    this.timer = null;
    this.firstPendingAt = 0;
    this.seq = 0;
    this.reset(emptyState(), 0);
  }

  reset(state, rev) {
    this.confirmed = state;
    this.rev = rev;
    this.sent = null;
    this.pending = [];
    this.view = cloneState(state);
  }

  get dirty() {
    return !!this.sent || this.pending.length > 0;
  }

  local(ops, { immediate = false } = {}) {
    ops = ops.filter((op) => !(op.t === 'text' && OT.isNoop(op.op)));
    if (!ops.length) return;
    applyOps(this.view, ops);
    if (!this.pending.length) this.firstPendingAt = Date.now();
    this.pending.push(...ops);
    this.schedule(immediate);
  }

  schedule(immediate = false) {
    const waitedTooLong = Date.now() - this.firstPendingAt >= this.maxWait;
    if (!this.flushDelay || immediate || waitedTooLong) return this.flushNow();

    clearTimeout(this.timer);
    const timeLeftBeforeMaxWait = Math.max(0, this.maxWait - (Date.now() - this.firstPendingAt));
    const wait = Math.min(this.flushDelay, timeLeftBeforeMaxWait);
    this.timer = setTimeout(() => this.flushNow(), wait);
  }

  flushNow() {
    clearTimeout(this.timer);
    this.timer = null;
    this.flush();
  }

  flush() {
    if (this.timer || this.sent || !this.pending.length || !this.connected) return;
    this.sent = { seq: ++this.seq, ops: compactOps(this.pending) };
    this.pending = [];
    this.send({ type: 'ops', baseRev: this.rev, seq: this.sent.seq, ops: this.sent.ops });
  }

  resend() {
    if (this.sent) {
      this.send({ type: 'ops', baseRev: this.rev, seq: this.sent.seq, ops: this.sent.ops });
    } else {
      this.flush();
    }
  }

  receive({ rev, clientId, seq, ops }) {
    if (rev <= this.rev) return 'stale';
    if (rev !== this.rev + 1) return 'gap';

    applyOps(this.confirmed, ops);
    this.rev = rev;

    if (clientId === this.clientId && this.sent && seq === this.sent.seq) {
      this.sent = null;
    } else {
      let theirOps = ops;
      if (this.sent) {
        const [sentRebased, theirRebased] = transformOps(this.sent.ops, theirOps);
        this.sent.ops = sentRebased;
        theirOps = theirRebased;
      }
      const [pendingRebased] = transformOps(this.pending, theirOps);
      this.pending = pendingRebased;
    }

    this.view = cloneState(this.confirmed);
    if (this.sent) applyOps(this.view, this.sent.ops);
    applyOps(this.view, this.pending);

    this.flush();
    this.onChange({ remote: clientId !== this.clientId });
    return 'ok';
  }
}
