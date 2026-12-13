// Version history: milestones, named versions, preview / diff and restore.
import * as OT from '/e1/ot.js';
import { STRUCTURE, numbering } from '/legal.js';
import { can, isLocked, visibleBlocks } from '/e1/document-model.js';
import { diffWords, wordDelta } from '/e1/word-diff.js';
import { $, ICON, api, ask, avatarHtml, confirmModal, esc, fmtDate, relTime, toast } from './util.js';
import { blockSnippet } from './connection.js';
import { state, canEdit, view } from './state.js';
import { commit } from './editor.js';
import { createBlockEl, updateBlockEl } from './render.js';
import { openPanel, refreshPanel } from './panel.js';

export const hist = { filter: 'milestones', open: new Set() };

function revSummary(rev) {
  const parts = [];
  if (rev.restoredTo !== null && rev.restoredTo !== undefined) parts.push(`↺ Restored to rev ${rev.restoredTo}`);
  if (rev.chars) parts.push(`+${rev.chars} chars`);
  if (rev.removedChars) parts.push(`−${rev.removedChars} chars`);
  if (rev.inserted) parts.push(`${rev.inserted} block${rev.inserted > 1 ? 's' : ''} added`);
  if (rev.deleted) parts.push(`${rev.deleted} removed`);
  if (rev.moved) parts.push('reordered');
  if (rev.formatted) parts.push('formatting');
  const reviewText = { submit: '🔒 submitted for review', approve: '✓ approved', reject: '✕ changes requested', reopen: '↺ reopened' };
  for (const action of rev.review || []) parts.push(reviewText[action]);
  return parts.join(' · ') || 'no change (dropped: clause was locked)';
}

export function renderHistory(body, data) {
  const canName = can(state.role, 'edit') || can(state.role, 'decide');

  const filterButtons = [['milestones', 'Milestones'], ['all', 'All revisions'], ['named', 'Named']]
    .map(([key, label]) => `<button data-filter="${key}" class="${hist.filter === key ? 'on' : ''}">${label}</button>`)
    .join('');
  const filterBar = `<div class="filter-seg">${filterButtons}</div>`;

  const milestoneCard = (milestone, i) => {
    const isCurrent = i === 0 && milestone.toRev === data.revision;
    const plural = (n) => (n > 1 ? 's' : '');

    const chips = [];
    if (milestone.restoredTo !== null) chips.push(`<span class="chip indigo">↺ Restored to rev ${milestone.restoredTo}</span>`);
    if (milestone.wordsAdded) chips.push(`<span class="chip add">+${milestone.wordsAdded} word${plural(milestone.wordsAdded)}</span>`);
    if (milestone.wordsRemoved) chips.push(`<span class="chip del">−${milestone.wordsRemoved} word${plural(milestone.wordsRemoved)}</span>`);
    if (milestone.blocksChanged) chips.push(`<span class="chip">Modified ${milestone.blocksChanged} clause${plural(milestone.blocksChanged)}</span>`);
    if (milestone.titleChanged) chips.push('<span class="chip">Title</span>');
    for (const event of milestone.events) chips.push(`<span class="chip amber">${esc(event)}</span>`);

    const isOpen = hist.open.has(milestone.toRev);
    const revRange = milestone.fromRev === milestone.toRev ? milestone.toRev : `${milestone.fromRev}–${milestone.toRev}`;
    const hasName = milestone.names.some((n) => n.revision === milestone.toRev);

    const revisionRows = milestone.revisions.map((rev) => {
      const time = new Date(rev.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
      return `<li><span>${rev.name ? `<b>${esc(rev.name)}</b> · ` : ''}${esc(revSummary(rev))}</span>
        <span class="r-meta">rev ${rev.revision} · ${esc(time)}
        <button class="btn sm" data-preview="${rev.revision}" data-prev="${rev.revision - 1}">View</button></span></li>`;
    }).join('');

    return `<div class="ms${isCurrent ? ' current' : ''}${isOpen ? ' open' : ''}" data-ms="${milestone.toRev}">
      <div class="ms-head" data-toggle="${milestone.toRev}">
        ${avatarHtml(milestone.userName, milestone.color)}
        <div class="ms-main">
          <div class="ms-top"><span class="ms-who">${esc(milestone.userName)}</span><span class="ms-when">${isCurrent ? 'Current version' : esc(relTime(milestone.endAt))}</span></div>
          <div class="ms-date">${esc(fmtDate(milestone.endAt))} · rev ${revRange}</div>
          ${milestone.names.map((n) => `<div class="ms-name">${ICON.tag} ${esc(n.name)}</div>`).join('')}
          <div class="ms-stats">${chips.join('') || '<span class="chip">Minor edits</span>'}</div>
        </div>
        <span class="chev">${ICON.chev}</span>
      </div>
      <div class="ms-actions">
        <button class="btn sm" data-preview="${milestone.toRev}" data-prev="${milestone.fromRev - 1}">Preview changes</button>
        ${canName ? `<button class="btn sm" data-name="${milestone.toRev}">${hasName ? 'Rename' : 'Name version'}</button>` : ''}
      </div>
      <ul class="ms-revs">${revisionRows}</ul>
    </div>`;
  };

  let list = '';
  if (hist.filter === 'milestones') {
    list = data.milestones.map(milestoneCard).join('') || '<p class="muted">No edits yet.</p>';
  } else if (hist.filter === 'all') {
    const rows = data.milestones.flatMap((m) => m.revisions.map((rev) => ({ ...rev, m })));
    const items = rows.map((rev) => {
      const smallAvatar = avatarHtml(rev.m.userName, rev.m.color, 'style="width:20px;height:20px;font-size:9px;background:' + esc(rev.m.color) + '"');
      return `<li><div class="row"><span class="who">${smallAvatar} ${esc(rev.m.userName)}</span>
      <button class="btn sm" data-preview="${rev.revision}" data-prev="${rev.revision - 1}">View</button></div>
      <div>${rev.name ? `<b>${esc(rev.name)}</b> · ` : ''}${esc(revSummary(rev))}</div><div class="muted">rev ${rev.revision} · ${esc(fmtDate(rev.at))}</div></li>`;
    }).join('');
    list = `<ul class="hist">${items || '<li class="muted">No revisions yet.</li>'}</ul>`;
  } else {
    list = data.names.length
      ? data.names.map((n) => `<div class="card"><div class="ms-name" style="margin:0">${ICON.tag} ${esc(n.name)}</div>
          <div class="meta">rev ${n.revision} · named by ${esc(n.user_name || '')} · ${esc(fmtDate(n.created_at))}</div>
          <div class="actions"><button class="btn sm" data-preview="${n.revision}" data-prev="${Math.max(0, n.revision - 1)}">Preview</button>
          ${canName ? `<button class="btn sm" data-name="${n.revision}">Rename</button>` : ''}</div></div>`).join('')
      : '<p class="muted">No named versions yet. Use “Name version” on a milestone to mark drafts such as “Client ready”.</p>';
  }

  body.innerHTML = `${filterBar}
    <p class="intro">Edits are grouped into milestones per author (10-minute inactivity window). Every revision stays individually signed in the audit log.</p>
    ${list}
    <div class="created-row"><span>Document created · rev 0${data.created?.name ? ` · <b>${esc(data.created.name)}</b>` : ''}</span><button class="btn sm" data-preview="0" data-prev="0">View</button></div>`;

  body.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.onclick = () => {
      hist.filter = btn.dataset.filter;
      renderHistory(body, data);
    };
  });
  body.querySelectorAll('[data-toggle]').forEach((head) => {
    head.onclick = () => {
      const key = +head.dataset.toggle;
      if (hist.open.has(key)) hist.open.delete(key);
      else hist.open.add(key);
      head.parentElement.classList.toggle('open');
    };
  });
  body.querySelectorAll('[data-preview]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      previewRevision(+btn.dataset.preview, { prevRev: Math.max(0, +btn.dataset.prev) });
    };
  });
  body.querySelectorAll('[data-name]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      nameVersion(+btn.dataset.name, data);
    };
  });
}

export async function nameVersion(rev, data) {
  const existing = (data?.names || []).find((n) => n.revision === rev)?.name || '';
  const name = await ask(
    existing ? `Rename version (rev ${rev})` : `Name this version (rev ${rev})`,
    'e.g. Draft v1, Client ready, Pre-review milestone',
    'Save',
    { value: existing });
  if (name === null) return null;

  try {
    await api(`/api/documents/${state.docId}/versions/name`, { method: 'POST', body: { revision: rev, name } });
    toast(name ? `Version named “${name}”` : 'Version name removed', 'ok');
    if (state.panelTab === 'history') refreshPanel();
    return name;
  } catch (err) {
    toast(err.message, 'bad');
    return null;
  }
}

// Version preview, diff and restore

export const pv = { rev: 0, prevRev: 0, compare: 'prev', cache: new Map() };

async function stateAtRev(rev) {
  const key = `${state.docId}:${rev}`;
  if (!pv.cache.has(key)) {
    pv.cache.set(key, (await api(`/api/documents/${state.docId}/version/${rev}`)).state);
  }
  return pv.cache.get(key);
}

async function previewRevision(rev, { prevRev = Math.max(0, rev - 1) } = {}) {
  state.client?.flushNow();
  pv.rev = rev;
  pv.prevRev = prevRev;
  $('pv-compare').value = pv.compare;
  $('preview').hidden = false;
  $('preview-body').innerHTML = '<div class="page"><p class="muted">Loading revision…</p></div>';
  await renderPreview();
}

function blockDisplay(block, label, diffMode, baseBlock, kind) {
  const el = createBlockEl(block.id);
  updateBlockEl(el, block, label, null);
  const textEl = el.querySelector('.text');
  textEl.contentEditable = 'false';
  el.classList.remove('locked');
  el.querySelector('.rbadge').textContent = '';
  if (!diffMode) return el;

  if (kind === 'added') {
    el.classList.add('pv-added');
    textEl.innerHTML = block.text ? `<ins>${esc(block.text)}</ins>` : '';
  } else if (kind === 'removed') {
    el.classList.add('pv-removed');
  } else if (kind === 'changed') {
    el.classList.add('pv-changed');
    textEl.innerHTML = diffWords(baseBlock.text, block.text).map((piece) => {
      if (piece.t === 'eq') return esc(piece.s);
      if (piece.t === 'add') return `<ins class="diff-add">${esc(piece.s)}</ins>`;
      return `<del class="diff-del">${esc(piece.s)}</del>`;
    }).join('');
    if (baseBlock.type !== block.type) {
      const oldTypeLabel = STRUCTURE.find((x) => x.type === baseBlock.type)?.label || baseBlock.type;
      el.insertAdjacentHTML('beforeend', `<span class="pv-typechange">was ${esc(oldTypeLabel)}</span>`);
    }
  }
  return el;
}

export async function renderPreview() {
  const token = (pv.token = (pv.token || 0) + 1);
  const rev = pv.rev;
  const vsCurrent = pv.compare === 'current';

  const [target, base] = await Promise.all([
    stateAtRev(rev),
    vsCurrent ? Promise.resolve(view()) : stateAtRev(pv.prevRev),
  ]);
  if (token !== pv.token) return;

  const diffMode = $('pv-diff').checked && !(rev === 0 && !vsCurrent);

  const from = base;
  const targetBlocks = visibleBlocks(target);
  const fromBlocks = visibleBlocks(from);
  const targetIds = new Set(targetBlocks.map((b) => b.id));
  const fromById = new Map(fromBlocks.map((b) => [b.id, b]));

  const rows = targetBlocks.map((block) => {
    let kind = 'same';
    if (!fromById.has(block.id)) kind = 'added';
    else if (fromById.get(block.id).text !== block.text || fromById.get(block.id).type !== block.type) kind = 'changed';
    return { b: block, kind };
  });

  // removed blocks go right after their predecessor in the base
  if (diffMode) {
    let previousId = null;
    for (const fromBlock of fromBlocks) {
      if (!targetIds.has(fromBlock.id)) {
        const at = previousId ? rows.findIndex((row) => row.b.id === previousId) + 1 : 0;
        rows.splice(at, 0, { b: fromBlock, kind: 'removed' });
      }
      previousId = fromBlock.id;
    }
  }

  const labels = numbering(targetBlocks);
  const page = document.createElement('div');
  page.className = 'page';

  const titleEl = document.createElement('div');
  titleEl.className = 'title';
  if (diffMode && from.title !== target.title) {
    titleEl.innerHTML = diffWords(from.title, target.title).map((piece) => {
      if (piece.t === 'eq') return esc(piece.s);
      if (piece.t === 'add') return `<ins>${esc(piece.s)}</ins>`;
      return `<del>${esc(piece.s)}</del>`;
    }).join('') || 'Untitled';
  } else {
    titleEl.textContent = target.title || 'Untitled';
  }
  page.append(titleEl);

  const list = document.createElement('div');
  list.className = 'blocks';
  let wordsAdded = 0;
  let wordsRemoved = 0;
  const countWords = (text) => (text.match(/\S+/g) || []).length;

  for (const { b: block, kind } of rows) {
    list.append(blockDisplay(block, kind === 'removed' ? null : labels.get(block.id), diffMode, fromById.get(block.id), kind));
    if (kind === 'added') {
      wordsAdded += countWords(block.text);
    } else if (kind === 'removed') {
      wordsRemoved += countWords(block.text);
    } else if (kind === 'changed') {
      const delta = wordDelta(fromById.get(block.id).text, block.text);
      wordsAdded += delta.added;
      wordsRemoved += delta.removed;
    }
  }
  page.append(list);
  $('preview-body').replaceChildren(page);

  const historyData = hist.lastData;
  const name = historyData?.names.find((n) => n.revision === rev)?.name;
  const isCurrent = state.client && rev === state.client.rev;
  if (name) $('preview-title').textContent = `${name}`;
  else if (rev === 0) $('preview-title').textContent = 'Original (empty) document';
  else $('preview-title').textContent = `Revision ${rev}${isCurrent ? ' · current version' : ''}`;

  const milestone = historyData?.milestones.find((m) => rev >= m.fromRev && rev <= m.toRev);
  const when = milestone ? fmtDate(milestone.revisions.find((r) => r.revision === rev)?.at || milestone.endAt) : null;
  $('preview-meta').textContent = [`rev ${rev}`, milestone ? `by ${milestone.userName}` : null, when].filter(Boolean).join(' · ');

  $('pv-legend').hidden = !diffMode;
  const words = (n) => `${n} word${n === 1 ? '' : 's'}`;
  if (!diffMode) {
    $('pv-stats').textContent = '';
  } else if (vsCurrent) {
    $('pv-stats').textContent = `Restoring would add ${words(wordsAdded)} and remove ${words(wordsRemoved)}`;
  } else {
    const since = pv.prevRev !== rev - 1 ? ` (since rev ${pv.prevRev})` : '';
    $('pv-stats').textContent = `${words(wordsAdded)} added · ${words(wordsRemoved)} removed${since}`;
  }

  $('pv-restore').hidden = !canEdit() || isCurrent;
  $('pv-name').hidden = !(can(state.role, 'edit') || can(state.role, 'decide'));
  $('pv-name').textContent = name ? 'Rename version' : 'Name version';
}

// Restore = ordinary ops from current -> target, sent as ONE new revision tagged with
// a 'mark' op. History is never rewritten; locked clauses are left alone.
export async function restoreRevision(rev) {
  const confirmed = await confirmModal(`Restore document to revision ${rev}?`,
    'The current text, block types and order are replaced by this version as a new revision. Nothing is removed from history and the restore is signed in the audit log. Locked or approved clauses are kept as they are; review decisions are not changed.',
    'Restore this version');
  if (!confirmed) return;

  state.client.flushNow();
  const target = await stateAtRev(rev);
  const current = view();
  const ops = [{ t: 'mark', kind: 'restore', rev }];
  let lockedKept = 0;

  if (current.title !== target.title) {
    ops.push({ t: 'text', id: 'title', op: OT.fromDiff(current.title, target.title) });
  }

  const wantedIds = new Set(visibleBlocks(target).map((b) => b.id));

  for (const id of Object.keys(current.blocks)) {
    const now = current.blocks[id];
    const then = target.blocks[id];
    const locked = !now.deleted && isLocked(now);

    if (!wantedIds.has(id)) {
      if (!now.deleted) {
        if (locked) lockedKept++;
        else ops.push({ t: 'delete', id });
      }
      continue;
    }

    if (locked) {
      if (now.text !== then.text || now.type !== then.type) lockedKept++;
      continue;
    }

    if (now.deleted) ops.push({ t: 'restore', id });
    if (now.text !== then.text) ops.push({ t: 'text', id, op: OT.fromDiff(now.text, then.text) });

    const props = {};
    for (const key of new Set([...Object.keys(now.props), ...Object.keys(then.props)])) {
      if (JSON.stringify(now.props[key]) !== JSON.stringify(then.props[key])) props[key] = then.props[key] ?? null;
    }
    if (now.type !== then.type || Object.keys(props).length) ops.push({ t: 'set', id, type: then.type, props });
  }

  const targetOrder = visibleBlocks(target).map((b) => b.id).filter((id) => current.blocks[id]);
  const currentOrder = visibleBlocks(current).map((b) => b.id).filter((id) => wantedIds.has(id));
  if (targetOrder.join() !== currentOrder.join()) {
    let previousId = null;
    for (const id of targetOrder) {
      ops.push({ t: 'move', id, after: previousId });
      previousId = id;
    }
  }

  if (ops.length === 1) {
    $('preview').hidden = true;
    if (lockedKept) {
      toast(`Nothing to restore: the only differences are in ${lockedKept} locked clause${lockedKept > 1 ? 's' : ''}, which restore never changes.`, 'warn');
    } else {
      toast('This version is identical to the current document.', '');
    }
    return;
  }

  commit(ops, { immediate: true });
  $('preview').hidden = true;
  const keptNote = lockedKept ? ` — ${lockedKept} locked clause${lockedKept > 1 ? 's' : ''} kept as-is` : '';
  toast(`Restored to revision ${rev}${keptNote}`, lockedKept ? 'warn' : 'ok');
  if (state.panelTab === 'history') setTimeout(refreshPanel, 600);
}

export async function showBlockVersions(id) {
  const versions = await api(`/api/documents/${state.docId}/blocks/${id}/versions`);
  openPanel('history');
  const body = $('panel-body');

  const items = versions.slice().reverse().map((v) => `<li><div class="row"><b>v${v.version}</b><button class="btn" data-rev="${v.revision}">Preview rev ${v.revision}</button></div>
      <div>${esc(v.actor || '')} · ${esc(v.type)} · ${esc(v.review_status)}${v.deleted ? ' · deleted' : ''}</div>
      <div class="muted">${esc(new Date(v.created_at).toLocaleString())}</div><div class="hash">${esc(v.content_hash)}</div></li>`).join('');

  body.innerHTML = `<p><button class="btn" id="back-hist">← All history</button></p>
    <h4>Versions of “${esc(blockSnippet(id))}”</h4>
    <ul class="hist">${items || '<li class="muted">No recorded versions yet.</li>'}</ul>`;

  $('back-hist').onclick = refreshPanel;
  body.querySelectorAll('[data-rev]').forEach((btn) => {
    btn.onclick = () => previewRevision(+btn.dataset.rev);
  });
}
