// E3: WebSocket sync. Per-document sessions, presence, ordered broadcast, replay on reconnect.
import { WebSocketServer } from 'ws';
import * as db from '../e2-review-store/index.js';
import { DocSession } from '../e1-concurrent-edit/sequencer.js';
import { COOKIE, cookies, isUuid } from './http-util.js';

// ---------------------------------------------------------------- Sessions: one DocSession per document that someone has open
export const sessions = new Map();
const loading = new Map();

async function openSession(docId) {
  if (sessions.has(docId)) return sessions.get(docId);
  // concurrent opens share one load
  if (loading.has(docId)) return loading.get(docId);

  const loadPromise = (async () => {
    const loaded = await db.loadDocument(docId);
    if (!loaded) return null;
    const session = new DocSession({
      docId,
      state: loaded.state,
      rev: loaded.rev,
      persist: (entry, nextState) => db.persistBatch(docId, entry, nextState),
      loadOps: (fromRev, toRev) => db.loadOps(docId, fromRev, toRev),
    });
    sessions.set(docId, session);
    return session;
  })();

  loading.set(docId, loadPromise);
  try {
    return await loadPromise;
  } finally {
    loading.delete(docId);
  }
}

function maybeCloseSession(session) {
  if (session.clients.size) return;
  const timer = setTimeout(() => {
    if (!session.clients.size && sessions.get(session.docId) === session) {
      sessions.delete(session.docId);
    }
  }, 30_000);
  // unref: the cleanup timer must not keep the process alive
  timer.unref();
}

// ---------------------------------------------------------------- WebSocket handling
const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
const sockets = new Map();

export function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

export function notifyUser(userId, msg) {
  for (const [ws, user] of sockets) {
    if (user.id === userId) send(ws, msg);
  }
}

function presenceOf(session) {
  return [...session.clients].map((client) => ({
    clientId: client.clientId,
    userId: client.user.id,
    name: client.user.name,
    color: client.user.color,
    role: client.role,
    blockId: client.cursor?.blockId ?? null,
    offset: client.cursor?.offset ?? null,
  }));
}

function broadcastPresence(session) {
  const msg = { type: 'presence', docId: session.docId, users: presenceOf(session) };
  for (const client of session.clients) send(client.ws, msg);
}

export function applyRoleChange(docId, userId, role) {
  const session = sessions.get(docId);
  if (!session) return;
  for (const client of [...session.clients]) {
    if (client.user.id !== userId) continue;
    if (!role) {
      send(client.ws, { type: 'removed', docId });
      session.clients.delete(client);
    } else {
      client.role = role;
      send(client.ws, { type: 'role', docId, role });
    }
  }
  broadcastPresence(session);
}

export async function onUpgrade(req, socket, head) {
  try {
    const url = new URL(req.url, 'http://x');
    const origin = req.headers.origin;
    const wrongOrigin = origin && new URL(origin).host !== req.headers.host;
    if (url.pathname !== '/ws' || wrongOrigin) throw new Error('bad origin');

    const user = await db.userForToken(cookies(req.headers.cookie)[COOKIE]);
    if (!user) throw new Error('unauthenticated');

    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, user));
  } catch {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
  }
}

function onConnection(ws, user) {
  sockets.set(ws, user);
  let conn = null;

  const leaveDocument = () => {
    if (!conn) return;
    conn.session.clients.delete(conn);
    broadcastPresence(conn.session);
    maybeCloseSession(conn.session);
    conn = null;
  };

  ws.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    try {
      if (msg.type === 'hello') {
        leaveDocument();
        if (!isUuid(msg.docId)) return send(ws, { type: 'error', fatal: true, message: 'bad document id' });

        const role = await db.getRole(msg.docId, user.id);
        if (!role) {
          return send(ws, { type: 'error', fatal: true, docId: msg.docId, message: 'You do not have access to this document.' });
        }

        const session = await openSession(msg.docId);
        if (!session) {
          return send(ws, { type: 'error', fatal: true, docId: msg.docId, message: 'Document not found.' });
        }

        const client = { ws, clientId: String(msg.clientId).slice(0, 64), user, role, session, cursor: null };

        // inside the queue so no batch slips in while this client catches up
        await session.run(async () => {
          send(ws, { type: 'role', docId: session.docId, role });
          const knowsARevision = Number.isInteger(msg.rev) && msg.rev >= 0 && msg.rev <= session.rev;
          if (knowsARevision) {
            for (const entry of await session.entriesSince(msg.rev)) {
              send(ws, { type: 'ops', docId: session.docId, ...entry });
            }
            send(ws, { type: 'ready', docId: session.docId, rev: session.rev });
          } else {
            send(ws, { type: 'snapshot', docId: session.docId, state: session.state, rev: session.rev });
          }
          session.clients.add(client);
        });

        conn = client;
        broadcastPresence(session);
        return;
      }

      if (!conn) return;
      const session = conn.session;

      if (msg.type === 'ops') {
        let entry;
        try {
          entry = await session.submit({
            clientId: conn.clientId,
            user: conn.user,
            role: conn.role,
            baseRev: msg.baseRev,
            seq: msg.seq,
            ops: msg.ops,
          });
        } catch (err) {
          console.warn(`rejected batch from ${conn.user.username} (${conn.role}): ${err.message}`);
          send(ws, { type: 'error', docId: session.docId, message: err.message });
          send(ws, { type: 'snapshot', docId: session.docId, state: session.state, rev: session.rev });
          return;
        }
        if (entry.duplicate) return;

        const out = { type: 'ops', docId: session.docId, ...entry, userName: conn.user.name };
        for (const client of session.clients) send(client.ws, out);
        return;
      }

      if (msg.type === 'presence') {
        conn.cursor = {
          blockId: typeof msg.blockId === 'string' ? msg.blockId.slice(0, 40) : null,
          offset: Number.isInteger(msg.offset) ? msg.offset : null,
        };
        broadcastPresence(session);
      }
    } catch (err) {
      console.error(err);
      send(ws, { type: 'error', message: 'server error' });
    }
  });

  ws.on('close', () => {
    leaveDocument();
    sockets.delete(ws);
  });
}
