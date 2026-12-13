// Block document model, shared by the browser, the server and the tests.
//
// state  = { title, content: [blockId...], blocks: { [id]: Block } }
// Block  = { id, type, text, props, deleted, review }
// review = { status: draft | under_review | approved | rejected, hash?, by?, byName?, at?, comment? }
// Deleted blocks stay as tombstones so "insert after X" always resolves.
//
// Ops:
//   { t: 'text', id, op }                          OT op on a block ('title' = page title)
//   { t: 'insert', id, after, type, text, props }  after = null means top
//   { t: 'delete', id } / { t: 'restore', id }
//   { t: 'set', id, type?, props? }
//   { t: 'move', id, after }
//   { t: 'review', id, action, hash?, comment? }   submit / approve / reject / reopen
//   { t: 'mark', kind: 'restore', rev }            metadata only
//
// Only these pairs need transforming: text vs text on the same block (OT), an edit vs a
// concurrent submit of that block (edit dropped), review vs review/delete (first wins).

import * as OT from './ot.js';

// Stored block types. The UI shows them with legal names:
//   heading_1     = Article heading (auto-numbered 1, 2, 3 ...)
//   numbered_list = Clause (1.1, 1.2 ...)
//   sub_clause    = Sub-clause ((a), (b) ...)
//   recital       = Recital (A, B ...)
//   definition    = Definition
//   heading_2/3   = Section heading / Sub-heading
//   to_do         = Condition / checklist item
//   quote         = Quoted extract
//   callout       = Drafting note
//   signature     = Signature block
//   divider       = Section break
export const BLOCK_TYPES = [
  'paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list', 'numbered_list',
  'to_do', 'quote', 'callout', 'code', 'divider',
  'recital', 'definition', 'sub_clause', 'signature',
];

export const ROLES = ['owner', 'editor', 'reviewer', 'viewer'];

// FR-08 role matrix (enforced by the server, mirrored by the UI).
export const PERMISSIONS = {
  owner:    { edit: true,  submit: true,  decide: false, reopen: true,  manage: true,  audit: true },
  editor:   { edit: true,  submit: true,  decide: false, reopen: false, manage: false, audit: true },
  reviewer: { edit: false, submit: false, decide: true,  reopen: false, manage: false, audit: true },
  viewer:   { edit: false, submit: false, decide: false, reopen: false, manage: false, audit: false },
};

export const can = (role, action) => !!PERMISSIONS[role]?.[action];

export const isLocked = (block) =>
  block.review?.status === 'under_review' || block.review?.status === 'approved';

export function emptyState() {
  return { title: '', content: [], blocks: {} };
}

export function newBlock(id, type = 'paragraph', text = '', props = {}) {
  return { id, type, text, props: { ...props }, deleted: false, review: { status: 'draft' } };
}

export function cloneState(state) {
  const blocks = {};
  for (const id in state.blocks) {
    const block = state.blocks[id];
    blocks[id] = {
      ...block,
      props: { ...block.props },
      review: { ...(block.review || { status: 'draft' }) },
    };
  }
  return { title: state.title, content: state.content.slice(), blocks };
}

export function visibleBlocks(state) {
  const result = [];
  for (const id of state.content) {
    const block = state.blocks[id];
    if (block && !block.deleted) result.push(block);
  }
  return result;
}

const CONTENT_OPS = new Set(['text', 'set', 'delete', 'restore']);
const EDIT_OPS = new Set(['text', 'insert', 'delete', 'restore', 'set', 'move']);

export function validateOp(state, op) {
  if (!op || typeof op !== 'object') throw new Error('operation must be an object');

  switch (op.t) {
    case 'text': {
      if (!OT.isValid(op.op)) throw new Error('malformed text op');
      const currentText = op.id === 'title' ? state.title : state.blocks[op.id]?.text;
      if (currentText === undefined) throw new Error(`unknown block ${op.id}`);
      if (OT.baseLength(op.op) !== currentText.length) throw new Error(`text op length mismatch on ${op.id}`);
      const maxLength = op.id === 'title' ? 5000 : 100000;
      if (OT.targetLength(op.op) > maxLength) throw new Error('text too long');
      return;
    }

    case 'insert':
      if (typeof op.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(op.id)) throw new Error('insert needs a uuid id');
      if (state.blocks[op.id]) throw new Error('block id already exists');
      if (!BLOCK_TYPES.includes(op.type)) throw new Error(`bad block type ${op.type}`);
      if (typeof (op.text ?? '') !== 'string' || (op.text ?? '').length > 100000) throw new Error('bad text');
      return;

    case 'delete':
    case 'restore':
    case 'move':
      if (!state.blocks[op.id]) throw new Error(`unknown block ${op.id}`);
      return;

    case 'set':
      if (!state.blocks[op.id]) throw new Error(`unknown block ${op.id}`);
      if (op.type !== undefined && !BLOCK_TYPES.includes(op.type)) throw new Error(`bad block type ${op.type}`);
      if (op.props !== undefined && (op.props === null || typeof op.props !== 'object' || Array.isArray(op.props))) {
        throw new Error('bad props');
      }
      return;

    case 'review':
      if (!state.blocks[op.id] || state.blocks[op.id].deleted) throw new Error(`unknown block ${op.id}`);
      if (!['submit', 'approve', 'reject', 'reopen'].includes(op.action)) throw new Error('bad review action');
      return;

    case 'mark':
      if (op.kind !== 'restore' || !Number.isInteger(op.rev) || op.rev < 0) throw new Error('bad mark');
      return;

    default:
      throw new Error(`unknown op type ${op.t}`);
  }
}

export function authorizeOp(state, op, role) {
  if (op.t === 'mark') {
    if (!can(role, 'edit')) throw new Error(`a ${role} cannot restore versions`);
    return;
  }

  if (EDIT_OPS.has(op.t)) {
    if (!can(role, 'edit')) throw new Error(`a ${role} cannot edit this document`);
    if (op.id !== 'title' && CONTENT_OPS.has(op.t) && isLocked(state.blocks[op.id])) {
      const status = state.blocks[op.id].review.status.replace('_', ' ');
      throw new Error(`block is locked (${status}) and cannot be changed`);
    }
    return;
  }

  if (op.t === 'review') {
    const block = state.blocks[op.id];
    const status = block.review?.status || 'draft';

    if (op.action === 'submit') {
      if (!can(role, 'submit')) throw new Error(`a ${role} cannot submit blocks for review`);
      if (status !== 'draft' && status !== 'rejected') throw new Error(`block is already ${status.replace('_', ' ')}`);
    } else if (op.action === 'approve' || op.action === 'reject') {
      if (!can(role, 'decide')) throw new Error(`only a reviewer can ${op.action} a block`);
      if (status !== 'under_review') throw new Error(`block is not under review (it is ${status.replace('_', ' ')})`);
      // the decision must quote the hash of the locked content
      if (op.hash !== block.review.hash) {
        throw new Error('content reference mismatch: the decision does not match the locked content');
      }
    } else if (op.action === 'reopen') {
      if (!can(role, 'reopen')) throw new Error('only the owner can reopen a locked block');
      if (status !== 'under_review' && status !== 'approved') throw new Error('block is not locked');
    }
  }
}

function placeAfter(content, id, after) {
  let index = after == null ? 0 : content.indexOf(after) + 1;
  // unknown anchor: append
  if (after != null && index === 0) index = content.length;
  content.splice(index, 0, id);
}

// Editing a rejected block puts it back into draft.
function markEdited(block) {
  if (block.review?.status === 'rejected') block.review = { status: 'draft' };
}

export function applyOp(state, op) {
  switch (op.t) {
    case 'mark':
      return;

    case 'text':
      if (op.id === 'title') {
        state.title = OT.apply(state.title, op.op);
      } else {
        const block = state.blocks[op.id];
        block.text = OT.apply(block.text, op.op);
        markEdited(block);
      }
      return;

    case 'insert':
      if (state.blocks[op.id]) return;
      state.blocks[op.id] = newBlock(op.id, op.type, op.text ?? '', op.props || {});
      placeAfter(state.content, op.id, op.after);
      return;

    case 'delete':
      state.blocks[op.id].deleted = true;
      return;

    case 'restore':
      state.blocks[op.id].deleted = false;
      return;

    case 'set': {
      const block = state.blocks[op.id];
      if (op.type !== undefined) block.type = op.type;
      if (op.props) {
        // null removes a prop
        for (const key in op.props) {
          if (op.props[key] === null) delete block.props[key];
          else block.props[key] = op.props[key];
        }
      }
      markEdited(block);
      return;
    }

    case 'move': {
      if (op.after === op.id) return;
      const currentIndex = state.content.indexOf(op.id);
      if (currentIndex >= 0) state.content.splice(currentIndex, 1);
      placeAfter(state.content, op.id, op.after);
      return;
    }

    case 'review': {
      const block = state.blocks[op.id];
      const who = { by: op.by, byName: op.byName, at: op.at };
      if (op.action === 'submit') {
        block.review = { status: 'under_review', hash: op.hash, ...who };
      } else if (op.action === 'approve') {
        block.review = { status: 'approved', hash: op.hash, ...who, submittedBy: block.review.byName };
      } else if (op.action === 'reject') {
        block.review = { status: 'rejected', hash: op.hash, ...who, comment: op.comment || '' };
      } else if (op.action === 'reopen') {
        block.review = { status: 'draft' };
      }
      return;
    }
  }
}

export function applyOps(state, ops) {
  for (const op of ops) applyOp(state, op);
}

// transformOp(a, b) -> [a', b']: both made against the same state, b was ordered first.
// a' === null means a is dropped.
export function transformOp(a, b) {
  if (a.id !== b.id) return [a, b];

  if (a.t === 'text' && b.t === 'text') {
    const [aText, bText] = OT.transform(a.op, b.op);
    return [{ ...a, op: aText }, { ...b, op: bText }];
  }
  // block got locked by a concurrent submit: drop the edit
  if (b.t === 'review' && b.action === 'submit' && CONTENT_OPS.has(a.t)) return [null, b];
  // first review decision wins
  if (a.t === 'review' && (b.t === 'review' || b.t === 'delete')) return [null, b];

  return [a, b];
}

export function transformOps(listA, listB) {
  let remainingA = listA;
  const transformedB = [];
  for (let opB of listB) {
    const nextA = [];
    for (const opA of remainingA) {
      const [newA, newB] = transformOp(opA, opB);
      if (newA) nextA.push(newA);
      opB = newB;
    }
    remainingA = nextA;
    transformedB.push(opB);
  }
  return [remainingA, transformedB];
}

export function compactOps(ops) {
  const result = [];
  for (const op of ops) {
    const last = result[result.length - 1];
    if (last && last.t === 'text' && op.t === 'text' && last.id === op.id) {
      result[result.length - 1] = { ...last, op: OT.compose(last.op, op.op) };
    } else {
      result.push(op);
    }
  }
  return result.filter((op) => !(op.t === 'text' && OT.isNoop(op.op)));
}
