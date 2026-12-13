// Editing: typing, keyboard handling, paste, gutter buttons, drag & drop, presence.
import * as OT from '/e1/ot.js';
import { isLocked, visibleBlocks } from '/e1/document-model.js';
import { $, toast, uuid } from './util.js';
import { state, blockOf, canEdit, editable, view } from './state.js';
import { caretRect, focusBlock, getSel, neighbours, setSel, setText, textElOf, textOf } from './dom.js';
import { closeMenu, handleMenuKey, openBlockMenu, openSlashMenu, updateSlashMenu } from './menus.js';
import { render } from './render.js';
import { wsSend } from './connection.js';

const CONTINUES = new Set(['bulleted_list', 'numbered_list', 'to_do', 'sub_clause', 'recital', 'definition']);

const MULTILINE = new Set(['code', 'signature']);

const SHORTCUTS = [
  [/^#\s$/, 'heading_1'],
  [/^##\s$/, 'heading_2'],
  [/^###\s$/, 'heading_3'],
  [/^[-*+]\s$/, 'bulleted_list'],
  [/^1[.)]\s$/, 'numbered_list'],
  [/^\[ ?\]\s$/, 'to_do'],
  [/^>\s$/, 'quote'],
  [/^\(a\)\s$/, 'sub_clause'],
  [/^---$/, 'divider'],
];

// word / punctuation boundaries are sent at once, plain typing is debounced
const BOUNDARY = /[\s.,;:!?)\]"']/;

export function commit(ops, { immediate } = {}) {
  if (immediate === undefined) {
    const structural = ops.length > 1 || ops.some((op) => op.t !== 'text');
    const wordBoundary = !structural && ops.some((op) =>
      op.op.some((component) => typeof component === 'string' && (component.length > 1 || BOUNDARY.test(component))));
    immediate = structural || wordBoundary;
  }
  state.client.local(ops, { immediate });
  render();
  sendPresenceSoon();
}

export function textOp(id, newText) {
  const oldText = id === 'title' ? view().title : blockOf(id).text;
  return { t: 'text', id, op: OT.fromDiff(oldText, newText) };
}

export function onInput(e) {
  const el = e.target;
  if (state.composing || !canEdit()) return;

  if (el.id === 'title') {
    const sel = getSel(el);
    commit([{ t: 'text', id: 'title', op: OT.fromDiff(view().title, textOf(el), sel?.end) }]);
    return;
  }

  const blockElement = el.closest('.block');
  if (!blockElement || !el.classList.contains('text')) return;
  const id = blockElement.dataset.id;
  const block = blockOf(id);
  if (!block) return;
  if (!editable(block)) {
    render();
    return;
  }

  const text = textOf(el);
  const sel = getSel(el);

  // flatten anything the browser inserted back into one text node
  if (el.childNodes.length > 1 || (el.firstChild && el.firstChild.nodeType !== 3)) {
    setText(el, text);
    if (sel) setSel(el, sel.start, sel.end);
  }

  const caret = sel?.end ?? text.length;
  commit([{ t: 'text', id, op: OT.fromDiff(block.text, text, caret) }]);

  if (block.type === 'paragraph') {
    const beforeCaret = text.slice(0, caret);
    for (const [pattern, type] of SHORTCUTS) {
      if (!pattern.test(beforeCaret)) continue;
      const afterCaret = text.slice(caret);

      if (type === 'divider') {
        const newId = uuid();
        commit([
          { t: 'set', id, type: 'divider' },
          textOp(id, ''),
          { t: 'insert', id: newId, after: id, type: 'paragraph', text: afterCaret, props: {} },
        ]);
        focusBlock(newId, 0);
      } else {
        commit([
          textOp(id, afterCaret),
          { t: 'set', id, type, props: type === 'to_do' ? { checked: false } : undefined },
        ]);
        focusBlock(id, 0);
      }
      return;
    }
  }

  if (e.data === '/' || (e.inputType === 'insertText' && text[caret - 1] === '/')) {
    if (caret === 1 || /\s/.test(text[caret - 2])) openSlashMenu(id, caret - 1);
  } else if (state.menu?.kind === 'slash' && state.menu.blockId === id) {
    updateSlashMenu();
  }
}

export function onKeyDown(e) {
  const el = e.target;
  if (state.menu && handleMenuKey(e)) return;
  if (!state.client) return;

  // title
  if (el.id === 'title') {
    if (e.key === 'Enter' || (e.key === 'ArrowDown' && !e.shiftKey)) {
      e.preventDefault();
      const visible = visibleBlocks(view());

      if (e.key === 'Enter' && canEdit()) {
        const title = view().title;
        const sel = getSel(el) || { start: title.length, end: title.length };
        const firstBlock = visible[0];

        if (sel.start === title.length && firstBlock && firstBlock.type === 'paragraph' && !firstBlock.text && editable(firstBlock)) {
          return focusBlock(firstBlock.id, 0);
        }

        const newId = uuid();
        commit([
          textOp('title', title.slice(0, sel.start)),
          { t: 'insert', id: newId, after: null, type: 'paragraph', text: title.slice(sel.end), props: {} },
        ]);
        focusBlock(newId, 0);
      } else if (visible[0]) {
        focusBlock(visible[0].id, 0);
      }
    }
    return;
  }

  // whole-block focus: dividers and locked / read-only blocks
  if (el.classList.contains('block')) {
    const id = el.dataset.id;
    const block = blockOf(id);
    const { prev, next } = neighbours(id);

    if ((e.key === 'Backspace' || e.key === 'Delete') && block?.type === 'divider' && canEdit()) {
      e.preventDefault();
      deleteBlock(id);
    } else if (e.key === 'ArrowUp' && prev) {
      e.preventDefault();
      focusBlock(prev.id);
    } else if (e.key === 'ArrowDown' && next) {
      e.preventDefault();
      focusBlock(next.id, 0);
    } else if (e.key === 'Enter' && canEdit()) {
      e.preventDefault();
      const newId = uuid();
      commit([{ t: 'insert', id: newId, after: id, type: 'paragraph', text: '', props: {} }]);
      focusBlock(newId, 0);
    }
    return;
  }

  // inside a block's text
  if (!el.classList.contains('text')) return;
  const id = el.closest('.block').dataset.id;
  const block = blockOf(id);
  if (!block || !editable(block)) return;

  const sel = getSel(el) || { start: 0, end: 0 };
  const text = block.text;
  const collapsed = sel.start === sel.end;
  const { prev, next } = neighbours(id);
  const ctrlOrCmd = e.ctrlKey || e.metaKey;
  if (e.isComposing || state.composing) return;

  if (e.key === 'Enter') {
    e.preventDefault();

    if (e.shiftKey || (MULTILINE.has(block.type) && !ctrlOrCmd)) {
      return replaceSelection(id, sel, '\n');
    }

    if (CONTINUES.has(block.type) && text === '') {
      commit([{ t: 'set', id, type: 'paragraph', props: { checked: null } }]);
      return focusBlock(id, 0);
    }

    const newId = uuid();
    const newType = CONTINUES.has(block.type) ? block.type : 'paragraph';

    if (sel.start === 0 && collapsed && text !== '') {
      commit([{ t: 'insert', id: newId, after: prev ? prev.id : null, type: newType, text: '', props: {} }]);
      return focusBlock(id, 0);
    }

    commit([
      textOp(id, text.slice(0, sel.start)),
      { t: 'insert', id: newId, after: id, type: newType, text: text.slice(sel.end), props: newType === 'to_do' ? { checked: false } : {} },
    ]);
    return focusBlock(newId, 0);
  }

  if (e.key === 'Backspace' && collapsed && sel.start === 0) {
    e.preventDefault();

    if (block.type !== 'paragraph') {
      commit([{ t: 'set', id, type: 'paragraph', props: { checked: null } }]);
      return focusBlock(id, 0);
    }
    if (!prev) return;

    if (prev.type === 'divider') {
      commit([{ t: 'delete', id: prev.id }]);
      return focusBlock(id, 0);
    }

    if (isLocked(prev)) {
      if (!text) {
        deleteBlock(id);
        return;
      }
      return toast('The block above is locked for review and cannot be merged.', 'bad');
    }

    const joinAt = prev.text.length;
    commit([textOp(prev.id, prev.text + text), { t: 'delete', id }]);
    return focusBlock(prev.id, joinAt);
  }

  if (e.key === 'Delete' && collapsed && sel.end === text.length && next) {
    e.preventDefault();
    if (next.type === 'divider') {
      commit([{ t: 'delete', id: next.id }]);
      return;
    }
    if (isLocked(next)) return toast('The next block is locked for review and cannot be merged.', 'bad');
    commit([textOp(id, text + next.text), { t: 'delete', id: next.id }]);
    return focusBlock(id, text.length);
  }

  if (e.key === 'Tab' && block.type === 'code') {
    e.preventDefault();
    return replaceSelection(id, sel, '  ');
  }

  if ((e.key === 'ArrowUp' || e.key === 'ArrowLeft') && collapsed && !e.shiftKey) {
    const atEdge = e.key === 'ArrowLeft' ? sel.start === 0 : onFirstLine(el, sel.start);
    if (atEdge) {
      if (!prev) {
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSel($('title'), view().title.length);
        }
        return;
      }
      e.preventDefault();
      if (e.key === 'ArrowUp') focusAtX(prev.id, caretRect(el, sel.start).left, 'last');
      else focusBlock(prev.id, 'end');
    }
    return;
  }

  if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && collapsed && !e.shiftKey) {
    const atEdge = e.key === 'ArrowRight' ? sel.end === text.length : onLastLine(el, sel.end);
    if (atEdge && next) {
      e.preventDefault();
      if (e.key === 'ArrowDown') focusAtX(next.id, caretRect(el, sel.end).left, 'first');
      else focusBlock(next.id, 0);
    }
    return;
  }

  if (ctrlOrCmd && ['b', 'i', 'u'].includes(e.key.toLowerCase())) e.preventDefault();
}

function onFirstLine(el, offset) {
  const caret = caretRect(el, offset);
  return caret.top - el.getBoundingClientRect().top < (caret.height || 20) * 0.8;
}

function onLastLine(el, offset) {
  const caret = caretRect(el, offset);
  const caretBottom = caret.bottom ?? caret.top + caret.height;
  return el.getBoundingClientRect().bottom - caretBottom < (caret.height || 20) * 0.8;
}

function focusAtX(id, x, line) {
  const block = blockOf(id);
  const el = textElOf(id);
  if (!block || !el || !editable(block) || block.type === 'divider') return focusBlock(id);

  const box = el.getBoundingClientRect();
  const y = line === 'first' ? box.top + 4 : box.bottom - 4;

  // Firefox: caretPositionFromPoint, Chrome/Safari: caretRangeFromPoint
  let offset = null;
  if (document.caretPositionFromPoint) {
    const pos = document.caretPositionFromPoint(x, y);
    if (pos && el.contains(pos.offsetNode)) offset = pos.offset;
  } else if (document.caretRangeFromPoint) {
    const range = document.caretRangeFromPoint(x, y);
    if (range && el.contains(range.startContainer)) offset = range.startOffset;
  }
  focusBlock(id, offset ?? (line === 'first' ? 0 : block.text.length));
}

function replaceSelection(id, sel, insert) {
  const block = blockOf(id);
  commit([textOp(id, block.text.slice(0, sel.start) + insert + block.text.slice(sel.end))]);
  setSel(textElOf(id), sel.start + insert.length);
}

export function deleteBlock(id) {
  const block = blockOf(id);
  if (isLocked(block)) return toast('Locked blocks cannot be deleted.', 'bad');

  const { prev, next, vis } = neighbours(id);
  const ops = [{ t: 'delete', id }];
  let focusTarget = prev || next;

  if (vis.length === 1) {
    const newId = uuid();
    ops.push({ t: 'insert', id: newId, after: id, type: 'paragraph', text: '', props: {} });
    focusTarget = { id: newId };
  }
  commit(ops);
  if (focusTarget) focusBlock(focusTarget.id);
}

export function onPaste(e) {
  const el = e.target.closest('.text, #title');
  if (!el) return;
  e.preventDefault();
  if (!canEdit()) return;

  const pasted = (e.clipboardData.getData('text/plain') || '').replace(/\r\n?/g, '\n');
  if (!pasted) return;

  if (el.id === 'title') {
    const sel = getSel(el) || { start: 0, end: 0 };
    const oneLine = pasted.replace(/\n/g, ' ');
    const title = view().title;
    commit([textOp('title', title.slice(0, sel.start) + oneLine + title.slice(sel.end))]);
    setSel(el, sel.start + oneLine.length);
    return;
  }

  const id = el.closest('.block').dataset.id;
  const block = blockOf(id);
  if (!editable(block)) return;

  const sel = getSel(el) || { start: block.text.length, end: block.text.length };
  const lines = pasted.split('\n');
  if (lines.length === 1 || MULTILINE.has(block.type)) return replaceSelection(id, sel, pasted);

  const textBefore = block.text.slice(0, sel.start);
  const textAfter = block.text.slice(sel.end);
  const ops = [textOp(id, textBefore + lines[0])];

  let insertAfter = id;
  let lastId = id;
  let lastLength = 0;

  for (let i = 1; i < lines.length; i++) {
    const newId = uuid();
    let line = lines[i];
    let type = 'paragraph';

    const heading = line.match(/^(#{1,3}) (.*)$/);
    if (heading) {
      type = ['heading_1', 'heading_2', 'heading_3'][heading[1].length - 1];
      line = heading[2];
    } else if (/^[-*•] /.test(line)) {
      type = 'bulleted_list';
      line = line.slice(2);
    } else if (/^\d+(\.\d+)*[.)]? /.test(line)) {
      type = 'numbered_list';
      line = line.replace(/^\d+(\.\d+)*[.)]? /, '');
    } else if (/^\([a-z]{1,3}\) /.test(line)) {
      type = 'sub_clause';
      line = line.replace(/^\([a-z]{1,3}\) /, '');
    } else if (/^"[^"]+" means /.test(line)) {
      type = 'definition';
    } else if (/^WHEREAS /.test(line)) {
      type = 'recital';
    } else if (/^\[[ x]\] /i.test(line)) {
      type = 'to_do';
      line = line.slice(4);
    }

    const isLastLine = i === lines.length - 1;
    ops.push({ t: 'insert', id: newId, after: insertAfter, type, text: isLastLine ? line + textAfter : line, props: {} });

    insertAfter = newId;
    lastId = newId;
    lastLength = line.length;
  }
  commit(ops);
  focusBlock(lastId, lastLength);
}

export function onBlocksClick(e) {
  const blockElement = e.target.closest('.block');
  if (!blockElement) return;
  const id = blockElement.dataset.id;

  if (e.target.closest('.add')) {
    if (!canEdit()) return;
    const newId = uuid();
    commit([{ t: 'insert', id: newId, after: id, type: 'paragraph', text: '/', props: {} }]);
    focusBlock(newId, 1);
    openSlashMenu(newId, 0);
    return;
  }

  if (e.target.closest('.drag') || e.target.closest('.rbadge')) {
    const anchor = e.target.closest('.drag, .rbadge');
    if (state.menu?.kind === 'block' && state.menu.blockId === id) return closeMenu();
    openBlockMenu(id, anchor);
    return;
  }

  if (e.target.matches('.marker input')) {
    if (!editable(blockOf(id))) {
      e.preventDefault();
      return;
    }
    commit([{ t: 'set', id, props: { checked: e.target.checked } }]);
    return;
  }

  if (blockElement.classList.contains('type-divider') || blockElement.classList.contains('locked')) {
    blockElement.focus();
  }
}

export function setupDrag() {
  const blocks = $('blocks');
  const dropLine = $('drop-line');
  let dropTarget = null;

  blocks.addEventListener('dragstart', (e) => {
    const handle = e.target.closest?.('.drag');
    if (!handle || !canEdit()) {
      if (handle) e.preventDefault();
      return;
    }
    const blockElement = handle.closest('.block');
    state.dragId = blockElement.dataset.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', state.dragId);
    e.dataTransfer.setDragImage(blockElement, 20, 12);
    closeMenu();
  });

  blocks.addEventListener('dragover', (e) => {
    if (!state.dragId) return;
    e.preventDefault();
    const target = e.target.closest('.block') || blocks.lastElementChild;
    if (!target) return;

    const box = target.getBoundingClientRect();
    const below = e.clientY > box.top + box.height / 2;
    dropTarget = { id: target.dataset.id, below };

    const pageBox = $('page').getBoundingClientRect();
    dropLine.hidden = false;
    dropLine.style.left = box.left - pageBox.left + 'px';
    dropLine.style.width = box.width + 'px';
    dropLine.style.top = (below ? box.bottom : box.top) - pageBox.top - 2 + 'px';
  });

  const endDrag = () => {
    state.dragId = null;
    dropTarget = null;
    dropLine.hidden = true;
  };

  blocks.addEventListener('dragleave', (e) => {
    if (!blocks.contains(e.relatedTarget)) dropLine.hidden = true;
  });

  blocks.addEventListener('drop', (e) => {
    e.preventDefault();
    if (state.dragId && dropTarget && dropTarget.id !== state.dragId) {
      const after = dropTarget.below ? dropTarget.id : neighbours(dropTarget.id).prev?.id ?? null;
      if (after !== state.dragId) commit([{ t: 'move', id: state.dragId, after }]);
    }
    endDrag();
  });

  blocks.addEventListener('dragend', endDrag);
}

let presenceTimer = null;
let lastPresence = '';

export function sendPresenceSoon() {
  if (presenceTimer) return;
  presenceTimer = setTimeout(() => {
    presenceTimer = null;
    if (!state.client?.connected) return;

    const active = document.activeElement;
    let blockId = null;
    let offset = null;
    if (active?.id === 'title') {
      blockId = 'title';
      offset = getSel(active)?.end ?? 0;
    } else if (active?.classList?.contains('text')) {
      blockId = active.closest('.block').dataset.id;
      offset = getSel(active)?.end ?? 0;
    } else if (active?.classList?.contains('block')) {
      blockId = active.dataset.id;
      offset = 0;
    }

    const key = `${blockId}:${offset}`;
    if (key === lastPresence) return;
    lastPresence = key;
    wsSend({ type: 'presence', blockId, offset });
  }, 80);
}
