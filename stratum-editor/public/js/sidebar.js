// Login, the document list and the profile button.
import { $, ICON, api, avatarHtml, confirmModal, esc, toast } from './util.js';
import { state } from './state.js';

export async function ensureUser() {
  try {
    return await api('/api/auth/me');
  } catch {
  }

  let registering = false;

  const updateForm = () => {
    $('login-heading').textContent = registering ? 'Create your Stratum Legal-Vault account' : 'Sign in to Stratum Legal-Vault';
    $('login-name-field').hidden = !registering;
    $('login-submit').textContent = registering ? 'Create account' : 'Sign in';
    $('login-toggle').textContent = registering ? 'Already have an account? Sign in' : 'New here? Create an account';
    $('login-password').autocomplete = registering ? 'new-password' : 'current-password';
    $('login-error').hidden = true;
  };

  $('login-toggle').onclick = () => {
    registering = !registering;
    updateForm();
  };
  updateForm();
  $('login').hidden = false;
  $('login-username').focus();

  return new Promise((resolve) => {
    $('login-form').onsubmit = async (e) => {
      e.preventDefault();
      const body = {
        username: $('login-username').value,
        password: $('login-password').value,
        name: $('login-name').value,
      };
      try {
        const user = await api(registering ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
        $('login').hidden = true;
        resolve(user);
      } catch (err) {
        $('login-error').textContent = err.message;
        $('login-error').hidden = false;
      }
    };
  });
}

let docs = [];

export async function refreshDocs() {
  docs = await api('/api/documents');
  renderDocList();
  if (state.docId && !docs.some((d) => d.id === state.docId)) {
    location.hash = '';
  }
}

export function renderDocList() {
  const nav = $('doc-list');
  const query = ($('doc-search')?.value || '').trim().toLowerCase();
  nav.textContent = '';

  const titleOf = (doc) => (doc.id === state.docId && state.client?.loaded ? state.client.view.title : doc.title) || 'Untitled';
  const matching = docs.filter((doc) => !query || titleOf(doc).toLowerCase().includes(query));

  $('doc-count').textContent = docs.length || '';
  if (!matching.length) {
    nav.innerHTML = `<div class="side-empty">${query ? 'No matching documents' : 'No documents yet'}</div>`;
  }

  for (const doc of matching) {
    const link = document.createElement('a');
    link.className = 'doc-item' + (doc.id === state.docId ? ' active' : '');
    link.href = `#/doc/${doc.id}`;
    link.title = `${titleOf(doc)} · you are ${doc.role}`;

    const status = doc.status || 'draft';
    const statusText = { draft: 'Draft', review: 'Review', approved: 'Approved' }[status];
    link.innerHTML = `<span class="d-ico">${ICON.doc}</span><span class="d-title"></span><span class="st-badge ${status}">${statusText}</span>`
      + (doc.role === 'owner' ? `<button class="d-archive" title="Archive">${ICON.archive}</button>` : '');
    link.querySelector('.d-title').textContent = titleOf(doc);

    link.querySelector('.d-archive')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      archiveDoc(doc.id, titleOf(doc));
    });
    nav.append(link);
  }
}

export async function archiveDoc(id, title) {
  const confirmed = await confirmModal(
    `Archive “${title}”?`,
    'It is removed for every collaborator but kept in PostgreSQL together with its complete signed audit trail.',
    'Archive');
  if (!confirmed) return;

  try {
    await api(`/api/documents/${id}`, { method: 'DELETE' });
    if (id === state.docId) location.hash = '';
    toast('Document archived', 'ok');
    refreshDocs();
  } catch (err) {
    toast(err.message, 'bad');
  }
}

export async function newDoc() {
  const doc = await api('/api/documents', { method: 'POST' });
  await refreshDocs();
  location.hash = `#/doc/${doc.id}`;
  setTimeout(() => $('title').focus(), 200);
}

export function renderProfile() {
  const tip = `${state.me.name} · @${state.me.username}${state.role ? ' · ' + state.role : ''}`;
  $('profile').innerHTML = `${avatarHtml(state.me.name, state.me.color, `title="${esc(tip)}" style="width:26px;height:26px;font-size:10.5px;background:${esc(state.me.color)}"`)}
    <button class="icon-btn" id="logout" title="Sign out">${ICON.signout}</button>`;
  $('logout').onclick = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    location.hash = '';
    location.reload();
  };
}
