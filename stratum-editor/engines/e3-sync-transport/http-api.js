// E3: REST API and security headers.
import express from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import * as db from '../e2-review-store/index.js';
import { verifyDocument } from '../e4-crypto-audit/audit-chain.js';
import { renderReport } from '../e4-crypto-audit/audit-report.js';
import { signingKeys, sha256, canonical, sign, ENCRYPT_AT_REST } from '../e4-crypto-audit/crypto.js';
import { can, ROLES, visibleBlocks } from '../e1-concurrent-edit/document-model.js';
import { root, COOKIE, isUuid, cookies, wrap, httpsEnabled, httpsPort } from './http-util.js';
import { sessions, notifyUser, applyRoleChange, send } from './ws-server.js';

export const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self' ws: wss:",
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

app.use(express.static(path.join(root, 'public')));

// only the browser-side E1 modules are served, never server code
const BROWSER_E1_FILES = new Set(['/ot.js', '/document-model.js', '/sync-client.js', '/word-diff.js']);
const serveE1 = express.static(path.join(root, 'engines', 'e1-concurrent-edit'));
app.use('/e1', (req, res, next) => {
  if (BROWSER_E1_FILES.has(req.path)) return serveE1(req, res, next);
  res.status(404).end();
});

// ---------------------------------------------------------------- Login / logout

async function auth(req, res, next) {
  req.token = cookies(req.headers.cookie)[COOKIE];
  req.user = await db.userForToken(req.token);
  if (!req.user) return res.status(401).json({ error: 'not signed in' });
  next();
}

function setCookie(req, res, token, maxAge = 604800) {
  const secureFlag = req.secure ? '; Secure' : '';
  res.set('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secureFlag}`);
}

app.post('/api/auth/register', wrap(async (req, res) => {
  const user = await db.registerUser(req.body || {});
  setCookie(req, res, await db.createSession(user.id));
  res.status(201).json(user);
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const user = await db.login(req.body?.username, req.body?.password);
  setCookie(req, res, await db.createSession(user.id));
  res.json(user);
}));

app.post('/api/auth/logout', wrap(async (req, res) => {
  await db.deleteSession(cookies(req.headers.cookie)[COOKIE]);
  setCookie(req, res, '', 0);
  res.status(204).end();
}));

app.get('/api/auth/me', wrap(auth), (req, res) => res.json(req.user));

// ---------------------------------------------------------------- Documents

const member = (action) => wrap(async (req, res, next) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'not found' });
  req.role = await db.getRole(req.params.id, req.user.id);
  if (!req.role) return res.status(403).json({ error: 'you do not have access to this document' });
  if (action && !can(req.role, action)) return res.status(403).json({ error: `a ${req.role} cannot do this` });
  next();
});

app.get('/api/documents', wrap(auth), wrap(async (req, res) => {
  const docs = await db.listDocuments(req.user.id);
  for (const doc of docs) {
    const live = sessions.get(doc.id);
    if (live) doc.title = live.state.title;
  }
  res.json(docs);
}));

app.post('/api/documents', wrap(auth), wrap(async (req, res) => {
  const doc = await db.createDocument({ user: req.user, firstBlockId: crypto.randomUUID() });
  notifyUser(req.user.id, { type: 'doclist' });
  res.status(201).json(doc);
}));

app.delete('/api/documents/:id', wrap(auth), member('manage'), wrap(async (req, res) => {
  const members = await db.listMembers(req.params.id);
  await db.archiveDocument(req.params.id, req.user);

  const live = sessions.get(req.params.id);
  if (live) {
    for (const client of live.clients) send(client.ws, { type: 'deleted', docId: live.docId });
    sessions.delete(req.params.id);
  }
  for (const m of members) notifyUser(m.id, { type: 'doclist' });
  res.status(204).end();
}));

app.get('/api/documents/:id/members', wrap(auth), member(), wrap(async (req, res) => {
  res.json({ role: req.role, members: await db.listMembers(req.params.id) });
}));

app.post('/api/documents/:id/members', wrap(auth), member('manage'), wrap(async (req, res) => {
  const role = req.body?.role === null ? null : String(req.body?.role || '');
  if (role !== null && !ROLES.includes(role)) return res.status(400).json({ error: 'unknown role' });

  const result = await db.setMember(req.params.id, req.user, String(req.body?.username || ''), role);
  applyRoleChange(req.params.id, result.userId, result.role);
  notifyUser(result.userId, { type: 'doclist' });
  res.json({ members: await db.listMembers(req.params.id) });
}));

app.get('/api/documents/:id/history', wrap(auth), member(), wrap(async (req, res) => {
  const milestones = await db.historyMilestones(req.params.id);
  if (milestones) res.json(milestones);
  else res.status(404).json({ error: 'not found' });
}));

app.get('/api/documents/:id/revisions', wrap(auth), member(), wrap(async (req, res) => {
  res.json(await db.history(req.params.id));
}));

app.post('/api/documents/:id/versions/name', wrap(auth), member(), wrap(async (req, res) => {
  if (!can(req.role, 'edit') && !can(req.role, 'decide')) {
    return res.status(403).json({ error: `a ${req.role} cannot name versions` });
  }
  await db.nameVersion(req.params.id, req.user, Number(req.body?.revision), req.body?.name);
  res.json(await db.versionNames(req.params.id));
}));

app.get('/api/documents/:id/version/:rev', wrap(auth), member(), wrap(async (req, res) => {
  const rev = Number.parseInt(req.params.rev, 10) || 0;
  const snapshot = await db.stateAt(req.params.id, rev);
  if (snapshot) res.json(snapshot);
  else res.status(404).json({ error: 'not found' });
}));

app.get('/api/documents/:id/blocks/:blockId/versions', wrap(auth), member(), wrap(async (req, res) => {
  if (!isUuid(req.params.blockId)) return res.status(404).json({ error: 'not found' });
  res.json(await db.blockVersions(req.params.id, req.params.blockId));
}));

app.get('/api/documents/:id/reviews', wrap(auth), member(), wrap(async (req, res) => {
  res.json(await db.reviewDecisions(req.params.id));
}));

// ---------------------------------------------------------------- Audit trail

app.get('/api/documents/:id/audit', wrap(auth), member('audit'), wrap(async (req, res) => {
  res.json(await db.auditEntries(req.params.id));
}));

app.get('/api/documents/:id/audit/verify', wrap(auth), member('audit'), wrap(async (req, res) => {
  res.json(await verifyDocument(db.pool, req.params.id));
}));

app.get('/api/documents/:id/audit/export', wrap(auth), member('audit'), wrap(async (req, res) => {
  const id = req.params.id;
  const [verification, entries, decisions, members, current] = await Promise.all([
    verifyDocument(db.pool, id),
    db.auditEntries(id),
    db.reviewDecisions(id),
    db.listMembers(id),
    db.loadDocument(id),
  ]);

  const reportData = {
    format: 'stratum-vault-audit-report/1',
    document: { id, title: current?.state.title ?? '', revision: verification.revision },
    exportedAt: new Date().toISOString(),
    exportedBy: { id: req.user.id, username: req.user.username, name: req.user.name },
    verification,
    members: members.map((m) => ({ username: m.username, name: m.name, role: m.role })),
    content: current
      ? visibleBlocks(current.state).map((b) => ({ id: b.id, type: b.type, text: b.text, review: b.review }))
      : [],
    reviewDecisions: decisions,
    auditLog: entries,
  };

  // The report is signed so it can be checked offline. Round-trip through JSON first
  // so what gets hashed is exactly what gets downloaded.
  const report = JSON.parse(JSON.stringify(reportData));
  report.reportHash = sha256(canonical(report));
  report.reportSignature = sign(report.reportHash);

  const safeTitle = (report.document.title || 'untitled').replace(/[^a-z0-9]+/gi, '-').slice(0, 40);
  const fileName = `audit-${safeTitle}-${id.slice(0, 8)}`;

  if (req.query.format === 'html') {
    res.set('Content-Disposition', `attachment; filename="${fileName}.html"`).type('html').send(renderReport(report));
  } else {
    res.set('Content-Disposition', `attachment; filename="${fileName}.json"`).json(report);
  }
}));

app.get('/api/audit/public-key', (req, res) => {
  const { publicPem, keyId } = signingKeys();
  res.json({ algorithm: 'Ed25519', keyId, publicKey: publicPem });
});

app.get('/api/config', (req, res) => res.json({
  encryptionAtRest: ENCRYPT_AT_REST,
  tls: req.secure,
  httpsUrl: httpsEnabled ? `https://localhost:${httpsPort}` : null,
}));
