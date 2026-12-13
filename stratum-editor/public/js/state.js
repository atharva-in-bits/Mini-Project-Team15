// Shared client state. Kept in one object so every module sees the same values.
import { can, isLocked } from '/e1/document-model.js';
import { uuid } from './util.js';

export const state = {
  me: null,          // signed-in user
  docId: null,       // open document
  role: null,        // my role on it
  client: null,      // SyncClient for it
  presence: [],      // other people in the document
  composing: false,  // IME composition in progress
  menu: null,        // open slash / block menu
  dragId: null,      // block being dragged
  panelTab: null,    // open side panel tab
  encryptionAtRest: false,
};

export const clientId = uuid();

export const canEdit = () => can(state.role, 'edit');
export const view = () => state.client.view;
export const blockOf = (id) => view().blocks[id];
export const editable = (block) => canEdit() && block && !isLocked(block);
