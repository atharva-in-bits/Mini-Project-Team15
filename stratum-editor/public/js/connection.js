// WebSocket connection, incoming messages, opening a document and roles.
import { SyncClient } from '/e1/sync-client.js';
import { can, emptyState } from '/e1/document-model.js';
import { $, toast } from './util.js';
import { EDIT_MODE, focusFirstEmpty } from './dom.js';
import { state, canEdit, clientId } from './state.js';
import { closeMenu } from './menus.js';
import { closePanel, refreshPanel, refreshPanelSoon } from './panel.js';
import { refreshDocs, renderDocList, renderProfile } from './sidebar.js';
import { render, renderAvatars, renderCursors, updateStatus } from './render.js';

let ws = null;
let backoff = 500;

export function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);

  ws.onopen = () => {
    backoff = 500;
    if (state.docId) hello();
  };

  ws.onclose = () => {
    if (state.client) state.client.connected = false;
    updateStatus();
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 8000);
  };

  ws.onmessage = (event) => onMessage(JSON.parse(event.data));
}

export function wsSend(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function hello(forceSnapshot = false) {
  const hasState = state.client && state.client.loaded && !forceSnapshot;
  wsSend({ type: 'hello', docId: state.docId, clientId, rev: hasState ? state.client.rev : null });
}

function onMessage(msg) {
  if (msg.type === 'doclist') {
    refreshDocs();
    return;
  }
  if (msg.type === 'deleted' && msg.docId === state.docId) {
    toast('This document was archived by its owner.');
    location.hash = '';
    refreshDocs();
    return;
  }
  if (msg.type === 'removed' && msg.docId === state.docId) {
    toast('Your access to this document was removed.', 'bad');
    location.hash = '';
    refreshDocs();
    return;
  }
  if (msg.type === 'error') {
    if (msg.fatal) {
      toast(msg.message, 'bad');
      if (!msg.docId || msg.docId === state.docId) location.hash = '';
      return;
    }
    toast(`Change rejected: ${msg.message}`, 'bad');
    return;
  }

  if (!state.client || msg.docId !== state.docId) return;

  if (msg.type === 'role') {
    const changed = state.role && state.role !== msg.role;
    state.role = msg.role;
    applyRole();
    if (changed) toast(`Your role is now ${state.role}.`);
  } else if (msg.type === 'snapshot') {
    state.client.reset(msg.state, msg.rev);
    state.client.loaded = true;
    state.client.connected = true;
    render();
    updateStatus();
    refreshPanel();
    if (!document.activeElement || document.activeElement === document.body) focusFirstEmpty();
  } else if (msg.type === 'ops') {
    const result = state.client.receive(msg);
    if (result === 'gap') return hello(true);

    if (msg.clientId !== clientId) announce(msg);

    if (msg.ops.some((op) => op.t === 'review')) {
      refreshPanel();
      refreshDocsSoon();
    } else if (state.panelTab === 'history') {
      refreshPanelSoon();
    }

    const isRestore = msg.ops.some((op) => op.t === 'mark' && op.kind === 'restore');
    if (msg.clientId !== clientId && isRestore) {
      const restoredRev = msg.ops.find((op) => op.t === 'mark').rev;
      toast(`${msg.userName || 'A collaborator'} restored the document to revision ${restoredRev}`, 'warn');
    }
  } else if (msg.type === 'ready') {
    state.client.connected = true;
    state.client.resend();
    updateStatus();
  } else if (msg.type === 'presence') {
    state.presence = msg.users;
    renderAvatars();
    renderCursors();
  }
}

function announce(msg) {
  for (const op of msg.ops) {
    if (op.t !== 'review') continue;
    const who = op.byName || msg.userName || 'Someone';
    const snippet = blockSnippet(op.id);

    if (op.action === 'submit') {
      const needsMe = can(state.role, 'decide') ? ' — your decision is needed' : '';
      toast(`${who} submitted “${snippet}” for review${needsMe}`);
    }
    if (op.action === 'approve') toast(`${who} approved “${snippet}”`, 'ok');
    if (op.action === 'reject') toast(`${who} rejected “${snippet}”${op.comment ? `: ${op.comment}` : ''}`, 'bad');
    if (op.action === 'reopen') toast(`${who} reopened “${snippet}”`);
  }
}

let docsTimer = null;
function refreshDocsSoon() {
  clearTimeout(docsTimer);
  docsTimer = setTimeout(refreshDocs, 800);
}

export function blockSnippet(id) {
  const text = state.client?.view.blocks[id]?.text || '';
  return text.length > 40 ? text.slice(0, 40) + '…' : text || 'block';
}

function openDoc(id) {
  closeMenu();
  state.docId = id;
  state.role = null;
  state.presence = [];

  if (!id) {
    state.client = null;
    $('editor').hidden = true;
    $('empty').hidden = false;
    $('banner').hidden = true;
    $('crumb').textContent = '';
    $('avatars').textContent = '';
    $('doc-actions').hidden = true;
    $('role-badge').hidden = true;
    closePanel();
    renderDocList();
    return;
  }

  $('editor').hidden = false;
  $('empty').hidden = true;
  $('doc-actions').hidden = false;
  $('blocks').textContent = '';
  $('title').textContent = '';

  // Typing is buffered for 500 ms (max 2 s) and merged into one op per block.
  // Word, punctuation and structural boundaries flush immediately (see commit()).
  state.client = new SyncClient({
    clientId,
    send: wsSend,
    flushDelay: 500,
    maxWait: 2000,
    onChange: () => {
      render();
      updateStatus();
    },
  });
  state.client.reset(emptyState(), 0);
  state.client.loaded = false;

  const originalLocal = state.client.local.bind(state.client);
  state.client.local = (ops, opts) => {
    originalLocal(ops, opts);
    updateStatus();
  };
  const originalFlushNow = state.client.flushNow.bind(state.client);
  state.client.flushNow = () => {
    originalFlushNow();
    updateStatus();
  };

  renderDocList();
  if (state.panelTab) refreshPanel();
  if (ws?.readyState === WebSocket.OPEN) hello();
}

function applyRole() {
  const badge = $('role-badge');
  badge.hidden = !state.role;
  badge.className = 'role-badge ' + state.role;
  badge.textContent = state.role || '';
  renderProfile();

  $('delete-btn').hidden = !can(state.role, 'manage');
  $('editor').classList.toggle('readonly', !canEdit());
  $('title').contentEditable = canEdit() ? EDIT_MODE : 'false';

  const bannerText = {
    reviewer: 'You are a <b>Reviewer</b>: you cannot edit text, but you can approve or reject blocks that are under review (🔒).',
    viewer: 'You are a <b>Viewer</b>: this document is read-only for you.',
  }[state.role];
  const banner = $('banner');
  banner.hidden = !bannerText;
  banner.innerHTML = bannerText || '';

  document.querySelectorAll('[data-tab="integrity"]').forEach((btn) => {
    btn.hidden = !can(state.role, 'audit');
  });
  render();
  refreshPanel();
}

export function route() {
  const match = location.hash.match(/^#\/doc\/([0-9a-f-]{36})$/i);
  openDoc(match ? match[1] : null);
}
