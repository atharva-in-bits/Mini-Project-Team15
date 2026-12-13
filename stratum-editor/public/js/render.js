// Draws the document, avatars, remote cursors and the save status.
import * as OT from '/e1/ot.js';
import { PLACEHOLDER, numbering } from '/legal.js';
import { isLocked, visibleBlocks } from '/e1/document-model.js';
import { $, STATUS_LABEL, avatarHtml, esc } from './util.js';
import { EDIT_MODE, blockEl, caretRect, getSel, setSel, setText, textElOf, textOf } from './dom.js';
import { state, canEdit, clientId, editable, view } from './state.js';
import { renderStarter } from './menus.js';

export function render() {
  if (!state.client) return;
  const doc = view();
  const active = document.activeElement;

  const titleEl = $('title');
  if (textOf(titleEl) !== doc.title && !(state.composing && active === titleEl)) {
    syncText(titleEl, doc.title, active === titleEl);
  }
  $('crumb').textContent = doc.title || 'Untitled';
  document.title = (doc.title || 'Untitled') + ' · Stratum Legal-Vault';

  const container = $('blocks');
  const visible = visibleBlocks(doc);

  const keepIds = new Set(visible.map((b) => b.id));
  for (const el of [...container.children]) {
    if (!keepIds.has(el.dataset.id)) el.remove();
  }

  const labels = numbering(visible);
  let underReviewCount = 0;

  visible.forEach((block, i) => {
    if (block.review?.status === 'under_review') underReviewCount++;

    const el = blockEl(block.id) || createBlockEl(block.id);
    updateBlockEl(el, block, labels.get(block.id), active);

    if (container.children[i] !== el) {
      const hadFocus = el.contains(active);
      const sel = hadFocus ? getSel(el.querySelector('.text')) : null;
      container.insertBefore(el, container.children[i] || null);
      if (hadFocus && sel) setSel(el.querySelector('.text'), sel.start, sel.end);
    }
  });

  renderStarter();

  const reviewCount = $('review-count');
  reviewCount.hidden = !underReviewCount;
  reviewCount.textContent = underReviewCount;

  renderCursors();
}

function syncText(el, text, focused) {
  if (!focused) return setText(el, text);
  const sel = getSel(el);
  const oldText = textOf(el);
  setText(el, text);
  if (sel) {
    const op = OT.fromDiff(oldText, text);
    setSel(el, OT.transformIndex(sel.start, op), OT.transformIndex(sel.end, op));
  }
}

export function createBlockEl(id) {
  const el = document.createElement('div');
  el.className = 'block';
  el.dataset.id = id;
  el.innerHTML = `
    <div class="gutter" contenteditable="false">
      <button class="add" title="Add a block below" tabindex="-1">+</button>
      <button class="drag" title="Drag to move · Click for options" draggable="true" tabindex="-1">⋮⋮</button>
    </div>
    <div class="marker" contenteditable="false"></div>
    <div class="text" spellcheck="true"></div>
    <button class="rbadge" contenteditable="false" tabindex="-1"></button>`;
  return el;
}

export function updateBlockEl(el, block, label, active) {
  const status = block.review?.status || 'draft';
  const locked = isLocked(block);
  const menuOpenHere = state.menu?.blockId === block.id && state.menu.kind === 'block';

  const className = `block type-${block.type} rs-${status}`
    + (block.props.checked ? ' checked' : '')
    + (locked ? ' locked' : '')
    + (menuOpenHere ? ' menu-open' : '');
  if (el.className !== className) el.className = className;

  const marker = el.querySelector('.marker');
  if (label) {
    if (marker.dataset.n !== label) marker.dataset.n = label;
  } else if (marker.dataset.n) {
    delete marker.dataset.n;
  }

  if (block.type === 'to_do') {
    let checkbox = marker.querySelector('input');
    if (!checkbox) {
      marker.innerHTML = '<input type="checkbox" tabindex="-1">';
      checkbox = marker.querySelector('input');
    }
    checkbox.checked = !!block.props.checked;
    checkbox.disabled = !editable(block);
  } else if (marker.firstChild) {
    marker.textContent = '';
  }

  const textEl = el.querySelector('.text');
  const hr = el.querySelector('hr');

  if (block.type === 'divider') {
    if (!hr) el.insertBefore(document.createElement('hr'), textEl);
    el.tabIndex = 0;
    if (textEl.contentEditable !== 'false') textEl.contentEditable = 'false';
  } else {
    hr?.remove();
    if (locked || !canEdit()) el.tabIndex = -1;
    else el.removeAttribute('tabindex');
    const mode = editable(block) ? EDIT_MODE : 'false';
    if (textEl.contentEditable !== mode) textEl.contentEditable = mode;
  }

  textEl.dataset.placeholder = PLACEHOLDER[block.type] || '';
  const focused = active === textEl;
  if (textOf(textEl) !== block.text && !(state.composing && focused)) {
    syncText(textEl, block.text, focused);
  }

  const badge = el.querySelector('.rbadge');
  const statusText = STATUS_LABEL[status] || '';
  if (badge.textContent !== statusText) badge.textContent = statusText;
  badge.className = 'rbadge ' + status;

  const review = block.review || {};
  const when = review.at ? ' · ' + new Date(review.at).toLocaleString() : '';
  if (status === 'under_review') {
    badge.title = `Submitted by ${review.byName || '…'}${when}\nLocked content SHA-256: ${review.hash || 'pending'}`;
  } else if (status === 'approved') {
    badge.title = `Approved by ${review.byName || '…'}${when}\nApproved content SHA-256: ${review.hash}`;
  } else if (status === 'rejected') {
    badge.title = `Rejected by ${review.byName || '…'}${review.comment ? ': ' + review.comment : ''}`;
  } else {
    badge.title = '';
  }
}

export function renderAvatars() {
  const box = $('avatars');
  box.textContent = '';

  const people = [];
  const seen = new Set();
  for (const user of state.presence) {
    if (!seen.has(user.userId)) {
      seen.add(user.userId);
      people.push(user);
    }
  }
  people.sort((a, b) => (a.userId === state.me.id ? -1 : b.userId === state.me.id ? 1 : 0));

  for (const user of people.slice(0, 4)) {
    const tip = `${user.name}${user.userId === state.me.id ? ' (you)' : ''} · ${user.role} · online`;
    box.insertAdjacentHTML('beforeend',
      avatarHtml(user.name, user.color, `data-tip="${esc(tip)}" style="background:${esc(user.color)};--ring:${esc(user.color)}"`));
  }
  if (people.length > 4) {
    const others = people.slice(4).map((u) => u.name).join(', ');
    box.insertAdjacentHTML('beforeend', `<span class="avatar more" data-tip="${esc(others)}">+${people.length - 4}</span>`);
  }
}

export function renderCursors() {
  const layer = $('cursors');
  layer.textContent = '';
  if (!state.client) return;
  const pageBox = $('page').getBoundingClientRect();

  for (const user of state.presence) {
    if (user.clientId === clientId || !user.blockId) continue;
    const el = user.blockId === 'title' ? $('title') : textElOf(user.blockId);
    if (!el) continue;

    const rect = caretRect(el, user.offset ?? 0);
    const caret = document.createElement('div');
    caret.className = 'rcaret';
    caret.style.cssText = `left:${rect.left - pageBox.left}px;top:${rect.top - pageBox.top}px;height:${rect.height || 22}px;background:${user.color}`;

    const nameTag = document.createElement('span');
    nameTag.style.background = user.color;
    nameTag.textContent = user.name;
    caret.append(nameTag);
    layer.append(caret);
  }
}

export function updateStatus() {
  const pill = $('status');
  if (!state.client) return;
  const label = pill.querySelector('.txt');

  if (!state.client.connected) {
    pill.className = 'sync-pill offline';
    label.textContent = 'Offline · changes kept locally';
    pill.title = 'Edits are stored and will sync when the connection returns';
  } else if (state.client.dirty) {
    pill.className = 'sync-pill saving';
    label.textContent = 'Saving…';
  } else {
    pill.className = 'sync-pill';
    label.textContent = state.encryptionAtRest ? 'Saved to Vault · Encrypted at rest' : 'Saved to Vault';
    pill.title = `Revision ${state.client.rev} · committed to PostgreSQL in one ACID transaction`;
  }
}
