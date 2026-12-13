// End-to-end check against a running server and database (FR-01 to FR-09).
// Usage: npm start, then npm run check:e2e
import WebSocket from 'ws';
import pg from 'pg';
import crypto from 'node:crypto';
import 'dotenv/config';
import * as OT from '../engines/e1-concurrent-edit/ot.js';
import { visibleBlocks } from '../engines/e1-concurrent-edit/document-model.js';
import { SyncClient } from '../engines/e1-concurrent-edit/sync-client.js';
import { decrypt, sha256, canonical } from '../engines/e4-crypto-audit/crypto.js';

const baseUrl = `http://localhost:${process.env.PORT || 3000}`;
const runTag = crypto.randomBytes(3).toString('hex');

let passed = 0;
let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}${extra ? '  — ' + extra : ''}`);
  if (ok) passed++;
  else failed++;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function createAccount(username, name) {
  const res = await fetch(baseUrl + '/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: `${username}_${runTag}`, name, password: 'demo-pass-123' }),
  });
  const user = await res.json();
  const cookie = res.headers.get('set-cookie').split(';')[0];

  const call = async (method, path, body) => {
    const response = await fetch(baseUrl + path, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = response.status === 204 ? null : await response.json().catch(() => null);
    return { status: response.status, data };
  };

  return { ...user, cookie, call };
}

function joinDocument(account, docId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${baseUrl.replace('http', 'ws')}/ws`, {
      headers: { cookie: account.cookie, origin: baseUrl },
    });
    const client = new SyncClient({ clientId: crypto.randomUUID(), send: (msg) => ws.send(JSON.stringify(msg)) });
    client.ws = ws;
    client.errors = [];
    client.role = null;

    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'hello', docId, clientId: client.clientId, rev: null }));
    });
    ws.on('unexpected-response', (_req, res) => reject(new Error(`ws ${res.statusCode}`)));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'role') {
        client.role = msg.role;
      } else if (msg.type === 'snapshot') {
        client.reset(msg.state, msg.rev);
        client.connected = true;
        resolve(client);
      } else if (msg.type === 'ops') {
        client.receive(msg);
      } else if (msg.type === 'error') {
        client.errors.push(msg.message);
        if (msg.fatal) reject(new Error(msg.message));
      }
    });
  });
}

const typeInto = (client, blockId, text, position) => {
  for (const ch of text) {
    const current = client.view.blocks[blockId].text;
    const at = position === 'end' ? current.length : Math.min(position, current.length);
    const updated = current.slice(0, at) + ch + current.slice(at);
    client.local([{ t: 'text', id: blockId, op: OT.fromDiff(current, updated) }]);
    if (position !== 'end') position++;
  }
};

async function attempt(client, ops) {
  const errorsBefore = client.errors.length;
  client.local(ops);
  await wait(400);
  return client.errors.slice(errorsBefore)[0] || null;
}

console.log('Stratum Legal-Vault end-to-end check\n');

const owner = await createAccount('atharva', 'Atharva (owner)');
const editor = await createAccount('varun', 'Varun (editor)');
const reviewer = await createAccount('sai', 'Sai (reviewer)');
const viewer = await createAccount('pruthvi', 'Pruthvi (viewer)');
const outsider = await createAccount('mallory', 'Mallory (no access)');

// FR-01 create a document, FR-08 roles
const doc = (await owner.call('POST', '/api/documents')).data;
check('FR-01 owner creates a document', !!doc?.id);

for (const [account, role] of [[editor, 'editor'], [reviewer, 'reviewer'], [viewer, 'viewer']]) {
  const res = await owner.call('POST', `/api/documents/${doc.id}/members`, { username: account.username, role });
  check(`FR-08 owner grants ${role} role`, res.status === 200);
}

const editorTriesToManage = await editor.call('POST', `/api/documents/${doc.id}/members`, { username: viewer.username, role: 'owner' });
check('FR-08 non-owner cannot manage access', editorTriesToManage.status === 403);
check('FR-08 outsider cannot open the document', (await outsider.call('GET', `/api/documents/${doc.id}/history`)).status === 403);

let outsiderRefused = false;
try {
  await joinDocument(outsider, doc.id);
} catch {
  outsiderRefused = true;
}
check('FR-08 outsider is refused on the real-time channel', outsiderRefused);

const ownerClient = await joinDocument(owner, doc.id);
const editorClient = await joinDocument(editor, doc.id);
const reviewerClient = await joinDocument(reviewer, doc.id);
const viewerClient = await joinDocument(viewer, doc.id);
check('roles delivered to clients',
  ownerClient.role === 'owner' && editorClient.role === 'editor' &&
  reviewerClient.role === 'reviewer' && viewerClient.role === 'viewer');

// FR-02 / FR-07 concurrent editing
const firstBlock = visibleBlocks(ownerClient.view)[0].id;
ownerClient.local([{ t: 'text', id: 'title', op: OT.fromDiff('', 'Mutual Non-Disclosure Agreement') }]);
typeInto(ownerClient, firstBlock, 'This Agreement is entered into by the Parties ', 0);
typeInto(editorClient, firstBlock, 'on the Effective Date.', 'end');

const clause = crypto.randomUUID();
editorClient.local([{
  t: 'insert', id: clause, after: firstBlock, type: 'numbered_list',
  text: 'The Receiving Party shall keep all Confidential Information secret for 5 years.', props: {},
}]);
const clause2 = crypto.randomUUID();
ownerClient.local([{ t: 'insert', id: clause2, after: clause, type: 'numbered_list', text: 'Governing law: India.', props: {} }]);
await wait(1200);

const sameView = (a, b) => JSON.stringify(a.view) === JSON.stringify(b.view);
check('FR-02 concurrent edits converge on all 4 clients',
  sameView(ownerClient, editorClient) && sameView(editorClient, reviewerClient) && sameView(reviewerClient, viewerClient),
  JSON.stringify(ownerClient.view.blocks[firstBlock].text));

// FR-08 edits are blocked for viewers and reviewers
const viewerEdit = await attempt(viewerClient, [{ t: 'text', id: firstBlock, op: OT.fromDiff(viewerClient.view.blocks[firstBlock].text, 'hacked') }]);
check('FR-08 viewer edit is rejected', /cannot edit/.test(viewerEdit || ''));
const reviewerEdit = await attempt(reviewerClient, [{ t: 'text', id: firstBlock, op: OT.fromDiff(reviewerClient.view.blocks[firstBlock].text, 'hacked') }]);
check('FR-08 reviewer edit is rejected', /cannot edit/.test(reviewerEdit || ''));

// FR-03 submitting a block locks it
editorClient.local([{ t: 'review', id: clause, action: 'submit' }]);
await wait(500);
const lockedReview = ownerClient.view.blocks[clause].review;
check('FR-03 editor submits block: it is locked (under review)',
  lockedReview.status === 'under_review' && /^[0-9a-f]{64}$/.test(lockedReview.hash), lockedReview.hash?.slice(0, 16));

const lockError = await attempt(ownerClient, [{ t: 'text', id: clause, op: OT.fromDiff(ownerClient.view.blocks[clause].text, 'changed during review') }]);
check('FR-03 owner edit of the locked block is rejected', /locked/.test(lockError || ''), lockError);
check('FR-03 delete of the locked block is rejected', /locked/.test(await attempt(editorClient, [{ t: 'delete', id: clause }]) || ''));
check('FR-03 double submit is rejected', /already under review/.test(await attempt(ownerClient, [{ t: 'review', id: clause, action: 'submit' }]) || ''));

// FR-04 review decisions
const editorApproves = await attempt(editorClient, [{ t: 'review', id: clause, action: 'approve', hash: lockedReview.hash }]);
check('FR-04 editor cannot approve', /only a reviewer/.test(editorApproves || ''));

const wrongHash = await attempt(reviewerClient, [{ t: 'review', id: clause, action: 'approve', hash: sha256('other text') }]);
check('FR-04 approval quoting different content is rejected', /mismatch/.test(wrongHash || ''), wrongHash);

reviewerClient.local([{ t: 'review', id: clause, action: 'approve', hash: reviewerClient.view.blocks[clause].review.hash }]);
await wait(500);
check('FR-04 reviewer approves the exact locked content',
  ownerClient.view.blocks[clause].review.status === 'approved' && ownerClient.view.blocks[clause].review.hash === lockedReview.hash);

const editApproved = await attempt(editorClient, [{ t: 'text', id: clause, op: OT.fromDiff(editorClient.view.blocks[clause].text, 'x') }]);
check('FR-04 approved block stays locked', /locked/.test(editApproved || ''));

editorClient.local([{ t: 'review', id: clause2, action: 'submit' }]);
await wait(400);
reviewerClient.local([{
  t: 'review', id: clause2, action: 'reject',
  hash: reviewerClient.view.blocks[clause2].review.hash,
  comment: 'Specify the courts of Bengaluru.',
}]);
await wait(400);
check('FR-04 reviewer rejects with a reason',
  ownerClient.view.blocks[clause2].review.status === 'rejected' &&
  ownerClient.view.blocks[clause2].review.comment.includes('Bengaluru'));

typeInto(editorClient, clause2, ' Courts of Bengaluru have exclusive jurisdiction.', 'end');
await wait(600);
check('FR-04 rejected block is editable again and returns to draft',
  ownerClient.view.blocks[clause2].review.status === 'draft' &&
  ownerClient.view.blocks[clause2].text.endsWith('jurisdiction.'));

// FR-05 / FR-06 / NFR-07 stored state
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const { rows: blockRows } = await db.query(
  'SELECT id, text, text_enc, review_status, review_hash, version FROM blocks WHERE document_id = $1', [doc.id]);
const clauseRow = blockRows.find((row) => row.id === clause);
check('NFR-07 block text is AES-256-GCM encrypted at rest',
  clauseRow.text === '' && clauseRow.text_enc.startsWith('v1.') &&
  decrypt(clauseRow.text_enc, `block:${clause}`) === ownerClient.view.blocks[clause].text);
check('FR-05 lock state committed in the database',
  clauseRow.review_status === 'approved' && clauseRow.review_hash === lockedReview.hash);

const { rows: [versionCount] } = await db.query('SELECT count(*)::int AS n FROM block_versions WHERE document_id = $1', [doc.id]);
const { rows: [decisionCount] } = await db.query('SELECT count(*)::int AS n FROM review_decisions WHERE document_id = $1', [doc.id]);
check('FR-06 block versions and review decisions recorded',
  versionCount.n > 0 && decisionCount.n === 4, `${versionCount.n} versions, ${decisionCount.n} decisions`);

let auditIsAppendOnly = false;
try {
  await db.query('DELETE FROM audit_log WHERE document_id = $1', [doc.id]);
} catch (err) {
  auditIsAppendOnly = /append-only/.test(err.message);
}
check('E4 audit_log rejects UPDATE/DELETE (append-only trigger)', auditIsAppendOnly);
await db.end();

const historyRes = await editor.call('GET', `/api/documents/${doc.id}/history`);
check('FR-06 version history lists who changed what', historyRes.status === 200 && historyRes.data.length >= 5);
const revisionZero = await editor.call('GET', `/api/documents/${doc.id}/version/0`);
check('FR-06 earlier revision can be reconstructed', revisionZero.data?.state?.title === '');

// FR-09 audit verification and export
check('FR-09 viewer cannot access the audit trail', (await viewer.call('GET', `/api/documents/${doc.id}/audit/verify`)).status === 403);

const verification = (await reviewer.call('GET', `/api/documents/${doc.id}/audit/verify`)).data;
check('FR-09 integrity verification passes', verification.valid,
  `${verification.entries} signed entries, ${verification.checks.filter((c) => c.ok).length}/${verification.checks.length} checks`);

const exported = (await reviewer.call('GET', `/api/documents/${doc.id}/audit/export`)).data;
const { reportHash, reportSignature, ...reportBody } = exported;
const publicKey = crypto.createPublicKey(exported.verification.publicKey);
check('FR-09 exported report is signed and the signature verifies offline',
  sha256(canonical(reportBody)) === reportHash &&
  crypto.verify(null, Buffer.from(reportHash, 'hex'), publicKey, Buffer.from(reportSignature, 'base64')));

for (const client of [ownerClient, editorClient, reviewerClient, viewerClient]) client.ws.close();
console.log(`\n${passed} passed, ${failed} failed  ·  document ${doc.id}`);
process.exit(failed ? 1 : 0);
