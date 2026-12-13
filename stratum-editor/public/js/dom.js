// contenteditable text, caret and selection helpers.
import { visibleBlocks } from '/e1/document-model.js';
import { $ } from './util.js';
import { blockOf, canEdit, editable, view } from './state.js';

// plaintext-only stops the browser inserting HTML into blocks (where supported)
const plaintextOnly = (() => {
  const testDiv = document.createElement('div');
  try {
    testDiv.contentEditable = 'plaintext-only';
  } catch {
    return false;
  }
  return testDiv.contentEditable === 'plaintext-only';
})();
export const EDIT_MODE = plaintextOnly ? 'plaintext-only' : 'true';

export function textOf(el) {
  if (plaintextOnly) {
    let text = '';
    el.childNodes.forEach((node, i) => {
      if (node.nodeType === 3) {
        text += node.data;
      } else if (node.nodeName === 'BR') {
        // a trailing <br> is the browser's placeholder, not content
        if (i !== el.childNodes.length - 1) text += '\n';
      } else {
        text += node.textContent;
      }
    });
    return text;
  }
  return el.innerText.replace(/\n$/, '');
}

export function setText(el, text) {
  el.textContent = text || '';
}

export function getSel(el) {
  const sel = getSelection();
  if (!sel.rangeCount || !el.contains(sel.anchorNode)) return null;

  const offsetOf = (node, offset) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.setEnd(node, offset);
    return range.toString().length;
  };

  const anchor = offsetOf(sel.anchorNode, sel.anchorOffset);
  const focus = offsetOf(sel.focusNode, sel.focusOffset);
  return { start: Math.min(anchor, focus), end: Math.max(anchor, focus) };
}

export function setSel(el, start, end = start) {
  el.focus({ preventScroll: true });
  const node = el.firstChild;
  const range = document.createRange();
  if (!node || node.nodeType !== 3) {
    range.setStart(el, 0);
    range.collapse(true);
  } else {
    range.setStart(node, Math.min(start, node.length));
    range.setEnd(node, Math.min(end, node.length));
  }
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

export function caretRect(el, offset) {
  const node = el.firstChild;
  const range = document.createRange();
  if (!node || node.nodeType !== 3) {
    range.selectNodeContents(el);
    range.collapse(true);
  } else {
    const safeOffset = Math.min(offset, node.length);
    range.setStart(node, safeOffset);
    range.setEnd(node, safeOffset);
  }
  const rects = range.getClientRects();
  if (rects.length) return rects[rects.length - 1];

  const box = el.getBoundingClientRect();
  const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 24;
  return { left: box.left, top: box.top, height: lineHeight, bottom: box.top + lineHeight };
}

export const blockEl = (id) => $('blocks').querySelector(`.block[data-id="${id}"]`);
export const textElOf = (id) => blockEl(id)?.querySelector('.text');

export function neighbours(id) {
  const visible = visibleBlocks(view());
  const index = visible.findIndex((b) => b.id === id);
  return { prev: visible[index - 1] || null, next: visible[index + 1] || null, index, vis: visible };
}

export function focusBlock(id, pos = 'end') {
  const block = blockOf(id);
  const el = textElOf(id);
  if (!block || !el) return;

  if (block.type === 'divider' || !editable(block)) {
    blockEl(id).focus();
    return;
  }

  const offset = pos === 'end' ? block.text.length : Math.min(pos, block.text.length);
  setSel(el, offset);

  const box = el.getBoundingClientRect();
  if (box.top < 60 || box.bottom > innerHeight - 40) el.scrollIntoView({ block: 'nearest' });
}

export function focusFirstEmpty() {
  if (!canEdit()) return;
  const visible = visibleBlocks(view());
  if (!view().title) return $('title').focus();
  if (visible.length === 1 && !visible[0].text) focusBlock(visible[0].id, 0);
}
