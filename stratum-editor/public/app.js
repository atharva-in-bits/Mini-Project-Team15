// Stratum Legal-Vault browser client: start-up and event wiring.
import { visibleBlocks } from '/e1/document-model.js';
import { $, api, uuid } from './js/util.js';
import { archiveDoc, ensureUser, newDoc, refreshDocs, renderDocList, renderProfile } from './js/sidebar.js';
import { state, canEdit, editable, view } from './js/state.js';
import { closeMenu, updateSlashMenu } from './js/menus.js';
import { closePanel, openPanel } from './js/panel.js';
import { commit, onBlocksClick, onInput, onKeyDown, onPaste, sendPresenceSoon, setupDrag } from './js/editor.js';
import { connect, route } from './js/connection.js';
import { focusBlock, textElOf } from './js/dom.js';
import { hist, nameVersion, pv, renderPreview, restoreRevision } from './js/history.js';
import { renderCursors } from './js/render.js';
import { setupReviewBar } from './js/review.js';

async function main() {
  state.me = await ensureUser();
  const config = await api('/api/config').catch(() => ({}));
  state.encryptionAtRest = !!config.encryptionAtRest;
  renderProfile();

  // Buttons
  $('new-doc').onclick = newDoc;
  $('empty-new').onclick = newDoc;

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.onclick = () => {
      if (btn.closest('#tabs')) state.panelTab = null;
      openPanel(btn.dataset.tab);
    };
  });
  $('panel-close').onclick = closePanel;

  $('preview-close').onclick = () => { $('preview').hidden = true; };
  $('preview').addEventListener('mousedown', (e) => {
    if (e.target === $('preview')) $('preview').hidden = true;
  });
  $('pv-diff').onchange = renderPreview;
  $('pv-compare').onchange = () => {
    pv.compare = $('pv-compare').value;
    renderPreview();
  };
  $('pv-restore').onclick = () => restoreRevision(pv.rev);
  $('pv-name').onclick = async () => {
    const newName = await nameVersion(pv.rev, hist.lastData);
    if (newName !== null) {
      hist.lastData = await api(`/api/documents/${state.docId}/history`);
      renderPreview();
    }
  };

  $('doc-search').addEventListener('input', renderDocList);
  setupReviewBar();
  $('delete-btn').onclick = () => state.docId && archiveDoc(state.docId, view().title || 'Untitled');

  // Editor events
  const editor = $('editor');
  editor.addEventListener('input', onInput);
  editor.addEventListener('keydown', onKeyDown);
  editor.addEventListener('paste', onPaste);

  editor.addEventListener('compositionstart', () => { state.composing = true; });
  editor.addEventListener('compositionend', (e) => {
    state.composing = false;
    onInput({ target: e.target, data: e.data, inputType: 'insertCompositionText' });
  });

  editor.addEventListener('focusout', () => setTimeout(() => {
    state.client?.flushNow();
    if (state.menu?.kind === 'slash' && !textElOf(state.menu.blockId)?.matches(':focus')) closeMenu();
    sendPresenceSoon();
  }, 0));

  $('blocks').addEventListener('click', onBlocksClick);
  $('blocks').addEventListener('mousedown', (e) => {
    if (e.target.closest('.add, .marker, .rbadge')) e.preventDefault();
  });

  $('tail').addEventListener('click', () => {
    if (!canEdit()) return;
    const visible = visibleBlocks(view());
    const last = visible[visible.length - 1];
    if (last && last.type === 'paragraph' && !last.text && editable(last)) return focusBlock(last.id, 0);
    const newId = uuid();
    commit([{ t: 'insert', id: newId, after: last ? last.id : null, type: 'paragraph', text: '', props: {} }]);
    focusBlock(newId, 0);
  });

  // Page-wide events
  document.addEventListener('selectionchange', () => {
    sendPresenceSoon();
    if (state.menu?.kind === 'slash') updateSlashMenu();
  });
  document.addEventListener('mousedown', (e) => {
    if (state.menu && !e.target.closest('#menu')) closeMenu();
  });
  editor.addEventListener('scroll', () => {
    if (state.menu) closeMenu();
  });
  addEventListener('resize', renderCursors);
  addEventListener('hashchange', route);

  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('ask').hidden) return;
      if (!$('preview').hidden) {
        $('preview').hidden = true;
        return;
      }
      if (!state.menu && !$('panel').hidden && !document.activeElement?.isContentEditable) closePanel();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      $('doc-search').focus();
      $('doc-search').select();
    }
  });

  addEventListener('beforeunload', (e) => {
    state.client?.flushNow();
    if (state.client?.dirty) e.preventDefault();
  });
  addEventListener('blur', () => state.client?.flushNow());

  setupDrag();

  await refreshDocs();
  connect();
  route();
}

main();
