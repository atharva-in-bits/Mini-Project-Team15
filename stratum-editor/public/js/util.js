// Small shared helpers: formatting, API calls, toasts and dialogs.

export const ICON = {
  doc: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 3v5h5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  archive: '<svg viewBox="0 0 24 24" width="14" height="14"><rect x="3" y="4" width="18" height="5" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="11" height="11"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  x: '<svg viewBox="0 0 24 24" width="11" height="11"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  info: '<svg viewBox="0 0 24 24" width="11" height="11"><path d="M12 11v6M12 7.5v.5" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  warn: '<svg viewBox="0 0 24 24" width="11" height="11"><path d="M12 7v6M12 16.5v.5" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>',
  chev: '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  tag: '<svg viewBox="0 0 24 24" width="12" height="12"><path d="M3 12V4h8l10 10-8 8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="7.5" cy="8.5" r="1.5" fill="currentColor"/></svg>',
  shield: '<svg viewBox="0 0 24 24" width="13" height="13"><path d="M12 3l7 3v6c0 4.4-3 7.8-7 9-4-1.2-7-4.6-7-9V6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  signout: '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const initials = (name) => (name || '?').split(/\s+/).map((word) => word[0]).join('').slice(0, 2).toUpperCase();

export const avatarHtml = (name, color, extraAttrs = '') =>
  `<span class="avatar" style="background:${esc(color || '#888')}" ${extraAttrs}>${esc(initials(name))}</span>`;

export function relTime(iso) {
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000;
  if (seconds < 45) return 'just now';

  const minutes = seconds / 60;
  if (minutes < 60) return `${Math.round(minutes)} minute${Math.round(minutes) === 1 ? '' : 's'} ago`;

  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)} hour${Math.round(hours) === 1 ? '' : 's'} ago`;

  const days = hours / 24;
  if (days < 30) return `${Math.round(days)} day${Math.round(days) === 1 ? '' : 's'} ago`;

  return new Date(iso).toLocaleDateString();
}

export const fmtDate = (iso) => new Date(iso).toLocaleString(undefined, {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
});

export const $ = (id) => document.getElementById(id);
export const uuid = () => crypto.randomUUID();

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

export const STATUS_LABEL = { under_review: '🔒 Under review', approved: '✓ Approved', rejected: '✕ Changes requested' };

export async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && !path.startsWith('/api/auth')) {
    location.reload();
    throw new Error('signed out');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `request failed (${res.status})`);
  return data;
}

export function toast(message, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  const icon = { ok: ICON.check, bad: ICON.x, warn: ICON.warn }[kind] || ICON.info;
  el.innerHTML = `<span class="t-ico">${icon}</span><span class="t-msg"></span>`;
  el.querySelector('.t-msg').textContent = message;
  $('toasts').append(el);

  while ($('toasts').children.length > 4) $('toasts').firstChild.remove();

  setTimeout(() => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 200);
  }, kind === 'bad' ? 5200 : 3400);
}

export function ask(title, placeholder = '', okLabel = 'OK', { value = '', text = '', confirmOnly = false } = {}) {
  return new Promise((resolve) => {
    $('ask-title').textContent = title;
    $('ask-text').textContent = text;
    $('ask-text').hidden = !text;
    $('ask-input').hidden = confirmOnly;
    $('ask-input').value = value;
    $('ask-input').placeholder = placeholder;
    $('ask-input').rows = confirmOnly ? 1 : placeholder.length > 40 ? 3 : 1;
    $('ask-ok').textContent = okLabel;
    $('ask').hidden = false;
    (confirmOnly ? $('ask-ok') : $('ask-input')).focus();

    const finish = (result) => {
      $('ask').hidden = true;
      resolve(result);
    };
    const cancelValue = confirmOnly ? false : null;

    $('ask-form').onsubmit = (e) => {
      e.preventDefault();
      finish(confirmOnly ? true : $('ask-input').value.trim());
    };
    $('ask-input').onkeydown = (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        $('ask-form').requestSubmit();
      }
    };
    $('ask-cancel').onclick = () => finish(cancelValue);
    $('ask').onmousedown = (e) => {
      if (e.target === $('ask')) finish(cancelValue);
    };
  });
}

export const confirmModal = (title, text, okLabel = 'Confirm') => ask(title, '', okLabel, { text, confirmOnly: true });
