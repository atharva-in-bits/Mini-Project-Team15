// Review workflow (E2): submit / approve / reject / reopen and the reviewer bar.
import { can } from '/e1/document-model.js';
import { $, ask } from './util.js';
import { state, blockOf } from './state.js';
import { commit } from './editor.js';

function review(id, action, comment) {
  const block = blockOf(id);
  if (!block) return;
  const op = { t: 'review', id, action };
  if (action === 'approve' || action === 'reject') op.hash = block.review.hash;
  if (comment) op.comment = comment;
  commit([op]);
}

async function rejectBlock(id) {
  const reason = await ask('Request changes to this clause', 'Reason — e.g. “Specify the notice period”', 'Send to drafters');
  if (reason === null) return;
  review(id, 'reject', reason);
}

export function reviewActions(block) {
  const status = block.review?.status || 'draft';
  const actions = [];

  if ((status === 'draft' || status === 'rejected') && can(state.role, 'submit') && block.type !== 'divider') {
    actions.push({ action: 'submit', label: 'Submit clause for review (lock)', ico: '🔒' });
  }
  if (status === 'under_review' && can(state.role, 'decide')) {
    actions.push({ action: 'approve', label: 'Approve this exact content', ico: '✓' });
    actions.push({ action: 'reject', label: 'Request changes (reject)…', ico: '✕', danger: true });
  }
  if ((status === 'under_review' || status === 'approved') && can(state.role, 'reopen')) {
    actions.push({ action: 'reopen', label: status === 'approved' ? 'Reopen for amendment' : 'Release review lock', ico: '↺' });
  }
  return actions;
}

export async function runReviewAction(id, action) {
  if (action === 'reject') return rejectBlock(id);
  if (action === 'reopen' && !confirm('Reopen this block? Its approval / review lock is released (recorded in the audit log).')) return;
  review(id, action);
}

let reviewBarBlockId = null;
let reviewBarTimer = null;

export function setupReviewBar() {
  const bar = $('review-bar');

  const hideSoon = () => {
    reviewBarTimer = setTimeout(() => {
      bar.hidden = true;
      reviewBarBlockId = null;
    }, 250);
  };

  $('blocks').addEventListener('mouseover', (e) => {
    const el = e.target.closest('.block.rs-under_review');
    if (!el || !can(state.role, 'decide')) return;
    clearTimeout(reviewBarTimer);
    reviewBarBlockId = el.dataset.id;

    const block = blockOf(reviewBarBlockId);
    $('rb-hash').textContent = 'SHA-256 ' + (block?.review?.hash || '').slice(0, 12) + '…';
    bar.hidden = false;

    const box = el.getBoundingClientRect();
    bar.style.top = Math.max(60, box.top - bar.offsetHeight - 6) + 'px';
    bar.style.left = Math.max(12, Math.min(box.right - bar.offsetWidth, innerWidth - bar.offsetWidth - 12)) + 'px';
  });

  $('blocks').addEventListener('mouseout', (e) => {
    if (e.target.closest('.block.rs-under_review') && !bar.contains(e.relatedTarget)) hideSoon();
  });
  bar.addEventListener('mouseenter', () => clearTimeout(reviewBarTimer));
  bar.addEventListener('mouseleave', hideSoon);
  $('editor').addEventListener('scroll', () => { bar.hidden = true; });

  $('rb-approve').onclick = () => {
    if (reviewBarBlockId) {
      review(reviewBarBlockId, 'approve');
      bar.hidden = true;
    }
  };
  $('rb-reject').onclick = () => {
    if (reviewBarBlockId) {
      const id = reviewBarBlockId;
      bar.hidden = true;
      rejectBlock(id);
    }
  };
}
