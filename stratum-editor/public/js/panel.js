// Side panel: reviews, integrity and share tabs.
import { PERMISSIONS, can, visibleBlocks } from '/e1/document-model.js';
import { $, ICON, STATUS_LABEL, api, avatarHtml, esc, toast } from './util.js';
import { blockEl } from './dom.js';
import { hist, renderHistory } from './history.js';
import { reviewActions, runReviewAction } from './review.js';
import { state, view } from './state.js';

const EVENT_LABEL = {
  document_created: 'Document created',
  member_added: 'Member added',
  member_role_changed: 'Role changed',
  member_removed: 'Member removed',
  edit: 'Edit committed',
  review_submitted: 'Clause submitted for review',
  review_approved: 'Clause approved',
  review_rejected: 'Changes requested on clause',
  review_reopened: 'Clause reopened',
  document_archived: 'Document archived',
};

const PANEL_TITLE = {
  reviews: 'Clause reviews',
  history: 'Version history',
  integrity: 'Integrity & audit',
  share: 'Share & access',
};

export function openPanel(tab) {
  if (state.panelTab === tab && !$('panel').hidden) return closePanel();
  state.panelTab = tab;
  $('panel').hidden = false;
  refreshPanel();
}

export function closePanel() {
  state.panelTab = null;
  $('panel').hidden = true;
  document.querySelectorAll('[data-tab]').forEach((btn) => btn.classList.remove('on'));
}

let panelTimer = null;
export function refreshPanelSoon() {
  clearTimeout(panelTimer);
  panelTimer = setTimeout(refreshPanel, 600);
}

export async function refreshPanel() {
  if (!state.panelTab || !state.docId) return;
  document.querySelectorAll('[data-tab]').forEach((btn) => btn.classList.toggle('on', btn.dataset.tab === state.panelTab));
  $('panel-title').textContent = PANEL_TITLE[state.panelTab] || '';

  const body = $('panel-body');
  const tab = state.panelTab;

  try {
    if (tab === 'reviews') {
      renderReviews(body, await api(`/api/documents/${state.docId}/reviews`));
    } else if (tab === 'history') {
      hist.lastData = await api(`/api/documents/${state.docId}/history`);
      if (state.panelTab === tab) renderHistory(body, hist.lastData);
    } else if (tab === 'integrity') {
      if (!can(state.role, 'audit')) {
        body.innerHTML = '<p class="muted">Viewers cannot access the audit trail.</p>';
        return;
      }
      renderIntegrity(body, await api(`/api/documents/${state.docId}/audit`), null);
    } else if (tab === 'share') {
      renderShare(body, await api(`/api/documents/${state.docId}/members`));
    }
  } catch (err) {
    if (state.panelTab === tab) body.innerHTML = `<p class="error">${esc(err.message)}</p>`;
  }
}

// Reviews tab
function renderReviews(body, decisions) {
  const visible = state.client ? visibleBlocks(view()) : [];
  const pending = visible.filter((b) => b.review?.status === 'under_review');
  const approved = visible.filter((b) => b.review?.status === 'approved');
  const rejected = visible.filter((b) => b.review?.status === 'rejected');

  const card = (block) => {
    const review = block.review;
    const actionButtons = reviewActions(block).map((a) => {
      const style = a.action === 'approve' ? 'ok' : a.action === 'reject' ? 'bad' : '';
      return `<button class="btn ${style}" data-act="${a.action}" data-id="${block.id}">${esc(a.ico + ' ' + a.label)}</button>`;
    }).join('');

    return `<div class="card" data-block="${block.id}">
      <div class="meta">${esc(STATUS_LABEL[review.status])} · ${esc(review.byName || '')} ${review.at ? '· ' + esc(new Date(review.at).toLocaleString()) : ''}</div>
      <div class="quote">${esc(block.text) || '<span class="muted">(empty)</span>'}</div>
      ${review.comment ? `<div class="meta">Reason: ${esc(review.comment)}</div>` : ''}
      ${review.hash ? `<div class="hash">SHA-256 ${esc(review.hash)}</div>` : ''}
      <div class="actions">
        <button class="btn" data-goto="${block.id}">Show in document</button>
        ${actionButtons}
      </div></div>`;
  };

  const decisionLog = decisions.slice().reverse().map((d) => `<li><div class="row"><span><b>${esc(d.actor)}</b> ${esc(d.action)}</span><span class="muted">rev ${d.revision}</span></div>
      <div class="muted">${esc(new Date(d.created_at).toLocaleString())}${d.comment ? ' · “' + esc(d.comment) + '”' : ''}</div><div class="hash">${esc(d.content_hash)}</div></li>`).join('');

  body.innerHTML = `
    <p class="muted">Submitting a block <b>locks</b> it in a database transaction: nobody can change it until a reviewer approves or rejects that exact content (bound by its SHA-256 hash).
    ${can(state.role, 'submit') ? 'Use the ⋮⋮ block menu → “Submit for review”.' : ''}</p>
    <h4>Awaiting decision (${pending.length})</h4>${pending.map(card).join('') || '<p class="muted">Nothing under review.</p>'}
    <h4>Rejected (${rejected.length})</h4>${rejected.map(card).join('') || '<p class="muted">None.</p>'}
    <h4>Approved (${approved.length})</h4>${approved.map(card).join('') || '<p class="muted">None.</p>'}
    <h4>Decision log</h4>
    <ul class="hist">${decisionLog || '<li class="muted">No decisions yet.</li>'}</ul>`;

  body.querySelectorAll('[data-act]').forEach((btn) => {
    btn.onclick = () => runReviewAction(btn.dataset.id, btn.dataset.act);
  });
  body.querySelectorAll('[data-goto]').forEach((btn) => {
    btn.onclick = () => {
      const el = blockEl(btn.dataset.goto);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el?.animate([{ outline: '2px solid var(--accent)' }, { outline: '2px solid transparent' }], 1200);
    };
  });
}

// Integrity tab

function renderIntegrity(body, entries, result) {
  let verdict;
  if (result) {
    const bigIcon = result.valid ? ICON.check.replace(/11/g, '16') : ICON.x.replace(/11/g, '16');
    const headline = result.valid
      ? 'Integrity verified — history is complete and unaltered'
      : 'Integrity FAILURE — tampering detected';
    verdict = `<div class="verdict ${result.valid ? 'ok' : 'bad'}"><span class="big">${bigIcon}</span>
        <span>${headline}</span></div>
       <ul class="checks">${result.checks.map((c) => `<li class="${c.ok ? 'ok' : 'bad'}">${esc(c.name)}</li>`).join('')}</ul>
       ${result.issues.length ? `<ul class="issues">${result.issues.map((issue) => `<li>${esc(issue.message)}</li>`).join('')}</ul>` : ''}
       <div class="muted">${result.entries} signed entries · revision ${result.revision} · verified ${esc(new Date(result.verifiedAt).toLocaleTimeString())}</div>
       <div class="hash">chain head ${esc(result.headHash)}<br>Ed25519 key ${esc(result.keyId)}</div>`;
  } else {
    verdict = '<p class="muted">Run a verification to recompute every SHA-256 link, check each Ed25519 signature, cross-check the edit log and replay the history against the stored (encrypted) content.</p>';
  }

  const chainItems = entries.slice().reverse().map((e) => `<li>
      <div class="row" style="display:flex;justify-content:space-between"><span class="ev">#${e.seq} ${esc(EVENT_LABEL[e.event_type] || e.event_type)}</span><span class="muted">${esc(new Date(e.recorded_at).toLocaleTimeString())}</span></div>
      <div>${esc(e.actor || 'system')}${auditDetail(e)}</div>
      <div class="hash" title="entry hash">${esc(e.entry_hash)}</div></li>`).join('');

  body.innerHTML = `
    <div class="card"><div class="actions" style="margin-top:0">
      <button class="btn-primary" id="verify-btn">${ICON.shield} Verify integrity</button>
      <a class="btn" href="/api/documents/${state.docId}/audit/export?format=html">Export report (HTML)</a>
      <a class="btn" href="/api/documents/${state.docId}/audit/export">Export (signed JSON)</a>
    </div></div>
    ${verdict}
    <h4>Audit chain (${entries.length} entries)</h4>
    <ul class="chain">${chainItems}</ul>`;

  $('verify-btn').onclick = async () => {
    $('verify-btn').textContent = 'Verifying…';
    const [verification, freshEntries] = await Promise.all([
      api(`/api/documents/${state.docId}/audit/verify`),
      api(`/api/documents/${state.docId}/audit`),
    ]);
    if (state.panelTab === 'integrity') renderIntegrity(body, freshEntries, verification);
    toast(verification.valid ? 'Integrity verified ✔' : 'Tampering detected ✘', verification.valid ? 'ok' : 'bad');
  };
}

function auditDetail(entry) {
  const payload = entry.payload || {};
  if (entry.event_type === 'edit') {
    return ` · rev ${payload.revision} · ${payload.blocks?.length || 0} block(s)`;
  }
  if (entry.event_type.startsWith('member')) {
    const roleInfo = payload.role || (payload.from ? payload.from + ' → ' + payload.to : payload.previousRole || '');
    return ` · @${esc(payload.username)} ${esc(roleInfo)}`;
  }
  if (entry.event_type.startsWith('review')) {
    return ` · rev ${payload.revision}${payload.comment ? ' · “' + esc(payload.comment) + '”' : ''}`;
  }
  return '';
}

// Share tab
function renderShare(body, { members }) {
  const canManage = can(state.role, 'manage');
  const ROLE_NAMES = ['owner', 'editor', 'reviewer', 'viewer'];

  const roleSelect = (member) => `<select data-user="${esc(member.username)}" ${!canManage || member.id === state.me.id ? 'disabled' : ''}>
      ${ROLE_NAMES.map((r) => `<option ${r === member.role ? 'selected' : ''}>${r}</option>`).join('')}</select>`;
  const tick = (allowed) => (allowed ? '<span class="y">✓</span>' : '<span class="n">—</span>');

  const memberRows = members.map((m) => `<div class="member">${avatarHtml(m.name, m.color)}
      <span class="who">${esc(m.name)}${m.id === state.me.id ? ' (you)' : ''}<small>@${esc(m.username)}</small></span>${roleSelect(m)}
      ${canManage && m.id !== state.me.id ? `<button class="btn bad" data-remove="${esc(m.username)}" title="Remove access">✕</button>` : ''}</div>`).join('');

  const inviteForm = canManage
    ? `<form class="add-member" id="add-member"><input id="add-user" placeholder="username" required>
      <select id="add-role"><option>editor</option><option>reviewer</option><option>viewer</option><option>owner</option></select>
      <button class="btn-primary">Invite</button></form>
      <p class="muted">Collaborators must register first. Every change of access is recorded in the signed audit log.</p>`
    : '<p class="muted">Only owners can change access.</p>';

  const permissionRows = [
    ['Edit text & blocks', 'edit'],
    ['Submit block for review', 'submit'],
    ['Approve / reject', 'decide'],
    ['Reopen locked block', 'reopen'],
    ['Manage access / archive', 'manage'],
    ['Verify & export audit', 'audit'],
  ].map(([label, action]) => `<tr><td>${label}</td>${ROLE_NAMES.map((r) => `<td>${tick(PERMISSIONS[r][action])}</td>`).join('')}</tr>`).join('');

  body.innerHTML = `
    <h4>People with access</h4>
    ${memberRows}
    ${inviteForm}
    <h4>Role permissions</h4>
    <table class="matrix"><tr><th>Action</th><th>Owner</th><th>Editor</th><th>Reviewer</th><th>Viewer</th></tr>
      ${permissionRows}
      <tr><td>Read document</td>${'<td><span class="y">✓</span></td>'.repeat(4)}</tr></table>`;

  const updateMember = async (username, newRole) => {
    try {
      const result = await api(`/api/documents/${state.docId}/members`, { method: 'POST', body: { username, role: newRole } });
      renderShare(body, result);
      toast(newRole ? `@${username} is now ${newRole}` : `Removed @${username}`, 'ok');
    } catch (err) {
      toast(err.message, 'bad');
      refreshPanel();
    }
  };

  body.querySelectorAll('select[data-user]').forEach((select) => {
    select.onchange = () => updateMember(select.dataset.user, select.value);
  });
  body.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.onclick = () => confirm(`Remove @${btn.dataset.remove}'s access?`) && updateMember(btn.dataset.remove, null);
  });
  const form = $('add-member');
  if (form) {
    form.onsubmit = (e) => {
      e.preventDefault();
      updateMember($('add-user').value, $('add-role').value);
    };
  }
}
