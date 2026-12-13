// Slash menu, block menu and inserting clauses / templates.
import { SECTIONS, STRUCTURE, TEMPLATES } from '/legal.js';
import { isLocked, visibleBlocks } from '/e1/document-model.js';
import { $, toast, uuid } from './util.js';
import { state, blockOf, canEdit, editable, view } from './state.js';
import { caretRect, focusBlock, getSel, setSel, textElOf } from './dom.js';
import { commit, deleteBlock, textOp } from './editor.js';
import { render } from './render.js';
import { reviewActions, runReviewAction } from './review.js';
import { showBlockVersions } from './history.js';

const ALL_SLASH = SECTIONS.flatMap(([section, items]) => items.map((item) => ({ ...item, sec: section })));

export function openSlashMenu(blockId, slashAt) {
  state.client?.flushNow();
  state.menu = { kind: 'slash', blockId, slashAt, index: 0, items: ALL_SLASH };
  updateSlashMenu();
}

export function updateSlashMenu() {
  const block = blockOf(state.menu.blockId);
  const el = textElOf(state.menu.blockId);
  const sel = el && getSel(el);

  if (!block || !sel || block.text[state.menu.slashAt] !== '/' || sel.end <= state.menu.slashAt) return closeMenu();

  const query = block.text.slice(state.menu.slashAt + 1, sel.end).toLowerCase();
  if (query.length > 30 || /\s\s/.test(query)) return closeMenu();

  state.menu.query = query;
  const words = query.split(/\s+/).filter(Boolean);
  state.menu.items = ALL_SLASH.filter((item) =>
    words.every((word) => item.label.toLowerCase().includes(word) || item.keys.includes(word)));
  state.menu.index = Math.min(state.menu.index, Math.max(0, state.menu.items.length - 1));

  const caret = caretRect(el, state.menu.slashAt);
  drawMenu(caret.left, caret.bottom + 6, false);
}

export function openBlockMenu(blockId, anchor) {
  const block = blockOf(blockId);
  if (!block) return;

  const items = [...reviewActions(block).map((action) => ({ ...action, review: true }))];
  if (editable(block)) {
    items.push({ action: 'delete', label: 'Delete', ico: '🗑', danger: true });
    items.push({ action: 'duplicate', label: 'Duplicate', ico: '⧉' });
  } else if (canEdit() && !isLocked(block)) {
    items.push({ action: 'delete', label: 'Delete', ico: '🗑', danger: true });
  }
  items.push({ action: 'versions', label: 'Clause version history', ico: '🕘' });
  if (editable(block)) {
    const otherTypes = STRUCTURE.filter((item) => item.type !== block.type);
    items.push(...otherTypes.map((item) => ({ ...item, label: `Turn into ${item.label}`, desc: '' })));
  }

  state.menu = { kind: 'block', blockId, index: 0, items };
  const box = anchor.getBoundingClientRect();
  drawMenu(box.left, box.bottom + 4, true);
  render();
}

function drawMenu(x, y, small) {
  const box = $('menu');
  box.className = 'menu' + (small ? ' small' : '');
  box.textContent = '';

  if (!state.menu.items.length) {
    box.innerHTML = '<div class="none">No results</div>';
  } else {
    let currentSection = null;
    state.menu.items.forEach((item, i) => {
      if (state.menu.kind === 'slash' && item.sec !== currentSection) {
        currentSection = item.sec;
        const heading = document.createElement('div');
        heading.className = 'sec';
        heading.textContent = currentSection;
        box.append(heading);
      }

      const row = document.createElement('div');
      row.className = 'item' + (i === state.menu.index ? ' active' : '') + (item.danger ? ' danger' : '');
      row.innerHTML = '<span class="ico"></span><span class="lbl"><span class="name"></span><span class="desc"></span></span>';
      row.querySelector('.ico').textContent = item.ico;
      row.querySelector('.name').textContent = item.label;
      row.querySelector('.desc').textContent = small ? '' : item.desc || '';

      row.onmousedown = (e) => {
        e.preventDefault();
        chooseMenu(i);
      };
      row.onmousemove = () => {
        if (state.menu.index !== i) {
          state.menu.index = i;
          highlightMenu();
        }
      };
      box.append(row);
    });
  }

  box.hidden = false;
  const height = box.offsetHeight;
  const width = box.offsetWidth;
  box.style.left = Math.max(8, Math.min(x, innerWidth - width - 8)) + 'px';
  box.style.top = (y + height > innerHeight - 8 ? Math.max(8, y - height - 30) : y) + 'px';
}

function highlightMenu() {
  const rows = $('menu').querySelectorAll('.item');
  rows.forEach((row, i) => row.classList.toggle('active', i === state.menu.index));
  rows[state.menu.index]?.scrollIntoView({ block: 'nearest' });
}

export function closeMenu() {
  if (!state.menu) return;
  const wasBlockMenu = state.menu.kind === 'block';
  state.menu = null;
  $('menu').hidden = true;
  if (wasBlockMenu && state.client) render();
}

export function handleMenuKey(e) {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeMenu();
    return true;
  }
  if (!state.menu.items.length) return false;

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    state.menu.index = (state.menu.index + 1) % state.menu.items.length;
    highlightMenu();
    return true;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    state.menu.index = (state.menu.index - 1 + state.menu.items.length) % state.menu.items.length;
    highlightMenu();
    return true;
  }
  if (e.key === 'Enter' || e.key === 'Tab') {
    e.preventDefault();
    chooseMenu(state.menu.index);
    return true;
  }
  return false;
}

function chooseMenu(index) {
  const openMenu = state.menu;
  const item = openMenu.items[index];
  closeMenu();
  if (!item) return;

  const id = openMenu.blockId;
  const block = blockOf(id);
  if (!block) return;

  // Slash menu
  if (openMenu.kind === 'slash') {
    const el = textElOf(id);
    const sel = getSel(el) || { end: openMenu.slashAt + 1 + (openMenu.query || '').length };
    const withoutCommand = block.text.slice(0, openMenu.slashAt) + block.text.slice(sel.end);

    if (item.kind === 'inline') {
      commit([textOp(id, block.text.slice(0, openMenu.slashAt) + item.insert + block.text.slice(sel.end))]);
      return setSel(textElOf(id), openMenu.slashAt + item.insert.length);
    }

    if (item.blocks) {
      return insertBlocks(id, withoutCommand, item.blocks, item.kind === 'template' ? item.title : null);
    }

    if (item.type === 'divider') {
      const newId = uuid();
      if (withoutCommand === '') {
        commit([
          textOp(id, ''),
          { t: 'set', id, type: 'divider' },
          { t: 'insert', id: newId, after: id, type: 'paragraph', text: '', props: {} },
        ]);
        return focusBlock(newId, 0);
      }
      commit([textOp(id, withoutCommand), { t: 'insert', id: newId, after: id, type: 'divider', text: '', props: {} }]);
      return focusBlock(id, openMenu.slashAt);
    }

    commit([
      textOp(id, withoutCommand),
      { t: 'set', id, type: item.type, props: item.type === 'to_do' ? { checked: false } : undefined },
    ]);
    return focusBlock(id, openMenu.slashAt);
  }

  // Block menu
  if (item.review) return runReviewAction(id, item.action);
  if (item.action === 'delete') return deleteBlock(id);
  if (item.action === 'versions') return showBlockVersions(id);
  if (item.action === 'duplicate') {
    const newId = uuid();
    commit([{ t: 'insert', id: newId, after: id, type: block.type, text: block.text, props: { ...block.props } }]);
    return focusBlock(newId);
  }
  if (item.type === 'divider') return commit([textOp(id, ''), { t: 'set', id, type: 'divider' }]);
  commit([{ t: 'set', id, type: item.type, props: item.type === 'to_do' ? { checked: false } : undefined }]);
  focusBlock(id);
}

function insertBlocks(id, currentText, blocks, title) {
  const ops = [];
  if (title && !view().title) ops.push(textOp('title', title));

  let insertAfter = id;
  let remaining = blocks;

  if (currentText.trim() === '') {
    const [type, text] = blocks[0];
    ops.push(
      textOp(id, type === 'divider' ? '' : text),
      { t: 'set', id, type, props: type === 'to_do' ? { checked: false } : undefined });
    remaining = blocks.slice(1);
  } else {
    ops.push(textOp(id, currentText));
  }

  let lastId = id;
  for (const [type, text] of remaining) {
    const newId = uuid();
    ops.push({ t: 'insert', id: newId, after: insertAfter, type, text, props: type === 'to_do' ? { checked: false } : {} });
    insertAfter = newId;
    lastId = newId;
  }

  commit(ops);
  focusBlock(lastId, 'end');
  toast(blocks.length > 1
    ? `Inserted ${blocks.length} blocks — fill in the [●] placeholders`
    : 'Clause inserted — fill in the [●] placeholders', 'ok');
}

export function renderStarter() {
  const box = $('starter');
  const visible = state.client ? visibleBlocks(view()) : [];
  const isEmptyDoc = !!state.client?.loaded && canEdit() && visible.length === 1 && !visible[0].text && visible[0].type === 'paragraph';

  box.hidden = !isEmptyDoc;
  if (!isEmptyDoc || box.dataset.ready) return;
  box.dataset.ready = '1';

  box.innerHTML = '<div class="starter-label">Start from a template</div>';
  for (const template of TEMPLATES) {
    const btn = document.createElement('button');
    btn.className = 'starter-btn';
    btn.innerHTML = '<span class="ico">📄</span><span><b></b><small></small></span>';
    btn.querySelector('b').textContent = template.label;
    btn.querySelector('small').textContent = `${template.blocks.length} blocks · ${template.desc}`;
    btn.onclick = () => {
      const first = visibleBlocks(view())[0];
      insertBlocks(first.id, '', template.blocks, template.title);
    };
    box.append(btn);
  }

  const blankBtn = document.createElement('button');
  blankBtn.className = 'starter-btn';
  blankBtn.innerHTML = '<span class="ico">✎</span><span><b>Blank document</b><small>Type / for clauses, definitions and legal blocks</small></span>';
  blankBtn.onclick = () => {
    box.hidden = true;
    focusBlock(visibleBlocks(view())[0].id, 0);
  };
  box.append(blankBtn);
}
