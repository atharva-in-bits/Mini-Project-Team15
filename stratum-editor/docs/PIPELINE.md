# How it works

What happens to a document from creation to a verified audit export, with the files and algorithms involved.
`engines/e1-concurrent-edit/` (OT, document model, sync client, word diff) runs in both the browser and the
server, so the client can predict exactly what the server will do with its edits.

## Setup and storage

```bash
npm install
cp .env.example .env     # DATABASE_URL=postgres://postgres:<password>@localhost:5432/stratum_editor
npm run db:setup         # create database, apply schema.sql and migrations
npm run tls:cert         # optional: HTTPS/WSS on :3443
npm start
```

On first start `crypto.js` creates `keys/data.key` (AES-256 key) and the Ed25519 audit key pair
(`audit_ed25519.pem` / `.pub.pem`). The key id is the first 16 hex chars of SHA-256 of the public key.

| Table | Contents |
|---|---|
| `users`, `sessions` | scrypt password hashes; sessions store only SHA-256 of the token |
| `documents` | title, ordered block ids (`content uuid[]`), `revision`, `initial_state`, audit chain head |
| `document_members` | role per document: owner / editor / reviewer / viewer |
| `blocks` | type, encrypted text (`text_enc`), props, review status, lock hash |
| `block_versions` | every change of every block, with a content hash |
| `review_decisions` | submit / approve / reject / reopen, bound to a content hash |
| `operations` | the server-ordered edit log, encrypted, one row per revision |
| `audit_log` | hash-chained, signed event log |
| `document_version_names` | named versions |

Triggers make `audit_log`, `operations` and `review_decisions` append-only.

## Accounts and sessions

Passwords are hashed with scrypt (`N=16384, r=8, p=1`, 16-byte salt) and stored as `scrypt$N$r$p$salt$hash`;
verification uses `timingSafeEqual`. A session is a random 32-byte token sent as an `HttpOnly; SameSite=Strict`
cookie; the database only stores its SHA-256. The WebSocket upgrade checks both the cookie and the `Origin`
header.

## Document model

```
state = { title, content: [blockId, ...], blocks: { id: { id, type, text, props, deleted, review } } }
review = { status: draft | under_review | approved | rejected, hash, by, at, comment }
```

Deleted blocks stay in `content` as tombstones, so "insert after X" always resolves even if X was deleted
concurrently. Every change is one of:

```
{t:'text',   id, op}                 OT edit of a block or the title
{t:'insert', id, after, type, text}  new block after `after`
{t:'delete'|'restore', id}           tombstone / un-tombstone
{t:'set',    id, type?, props?}      block type or properties
{t:'move',   id, after}              reorder
{t:'review', id, action, hash?}      submit / approve / reject / reopen
{t:'mark',   kind:'restore', rev}    metadata: this batch restores revision N
```

Creating a document is one transaction: the `documents` row (with `initial_state` = empty title + one empty
paragraph), the block, the owner membership, and two audit entries (`document_created`, `member_added`).

## Real-time channel

The client opens `/ws` and sends `hello {docId, clientId, rev}`. The server checks membership, loads (or reuses)
the document's `DocSession` (decrypting every block), and replies with `role` and then either a full
`snapshot`, or, for a reconnecting client at revision *r*, every batch after *r* followed by `ready`.
Presence messages `{blockId, offset}` drive the avatars and remote cursors.

## Edit pipeline (E1)

**1. Keystroke to op.** `OT.fromDiff` takes the common prefix and suffix of old and new text; the middle is the
change. The caret resolves ambiguous cases (typing "a" into "aa") and surrogate pairs are never split.

```
"The Party" -> "The Receiving Party"    op = [4, "Receiving ", 5]
```

**2. Optimistic apply and batching (`SyncClient`).** The op is applied to the local view at once and queued.
It is sent after 500 ms of quiet or 2 s after the first unsent keystroke; word boundaries, Enter, paste,
format changes, the `/` menu, blur and unload send immediately. `compactOps` merges consecutive text ops on a
block with `OT.compose` (`apply(S, compose(a, b)) == apply(apply(S, a), b)`). The client tracks:

```
confirmed  state at server revision `rev`
sent       the single batch in flight
pending    local ops not yet sent
view       confirmed + sent + pending
```

**3. Server sequencer (`DocSession.submit`).** Batches for a document go through a promise queue (a
per-document mutex). For each batch the server:
1. drops duplicates by `(clientId, seq)` (resends after a reconnect);
2. transforms it against every batch committed after its `baseRev`;
3. validates and authorizes each op against the state at the moment it applies (role, lock state, hash);
4. persists it (below), and only then advances the in-memory state;
5. broadcasts `ops {rev, clientId, seq, ops}` to everyone; the sender treats it as its ack.

**4. Transform.** `transform(a, b) -> [a', b']` with `apply(apply(S, a), b') == apply(apply(S, b), a')` (TP1).
Walking both ops together: inserts are kept and the other side retains over them (on a tie, `a` goes first);
retain/retain keeps the shorter length; delete/delete emits nothing; delete vs retain keeps the delete.
Ops on different blocks don't interact, and structural ops need no transform because every replica applies
them in server order. Two review rules: an edit to a block that was concurrently submitted is dropped, and of
two concurrent review ops on a block the first wins.

**5. Rebase (`SyncClient.receive`).** For another user's batch `B`:

```
confirmed = apply(confirmed, B); rev++
[sent', B'] = transformOps(sent, B)
[pending']  = transformOps(pending, B')
view = confirmed + sent' + pending'
```

This is the same transform the server applies to the in-flight batch, so all replicas apply the same sequence
and converge. `OT.transformIndex` keeps remote carets in place.

## Persistence (E2)

`persistBatch` writes a batch in one transaction:
1. `UPDATE documents SET revision = n ... WHERE id = $1 AND revision = n-1` — takes the row lock (serialising
   writers) and fails if the revision moved;
2. insert the encrypted batch into `operations` with `ops_hash = SHA-256(canonical(ops))`;
3. upsert each touched block and add a `block_versions` row with its content hash;
4. append the `edit` audit entry, plus a `review_decisions` row and `review_*` entry per review op, and
   `version_restored` for restores;
5. commit.

Any error, including a killed connection, rolls everything back and the in-memory state is untouched.

**Encryption at rest.** AES-256-GCM with a fresh 12-byte IV, stored as `"v1." + base64(iv | tag | ciphertext)`.
The associated data is `block:<id>` or `ops:<doc>:<rev>`, so a ciphertext moved to another row fails to decrypt,
as does any modified byte.

## Review locking

```
draft ──submit──▶ under_review (locked) ──approve──▶ approved (locked)
  ▲                    │   └──reject──▶ rejected ──(edit)──▶ draft
  └───reopen (owner)───┘           (approved can also be reopened)
```

- **Submit** (editor/owner): the server computes `hash = SHA-256("stratum-block:" + text)` from its own copy and
  stamps who and when. From then on every text/set/delete/restore op on the block is rejected, for everyone.
- **Approve / reject** (reviewer): the op must carry the hash the reviewer saw. The server checks it against the
  lock hash and re-hashes the current text, so a decision is bound to the exact wording.
- A rejected block becomes editable and returns to draft on the first edit. Approved blocks stay locked until
  the owner reopens them. Every step is one transaction with its own audit entry.

## Version history

- **Milestones** (`historyMilestones`): replay the edit log from `initial_state` and group consecutive revisions
  by the same author with no gap over 10 minutes (a named version also ends a milestone). Word counts come from
  diffing each touched block's text before and after the milestone.
- **Named versions** are rows in `document_version_names` plus a signed `version_named` entry.
- **Word diff** (`diffWords`): tokenize into words and whitespace, strip the common prefix/suffix, fill the LCS
  table (`Uint32Array`, capped size), then walk it to emit equal / deleted / inserted runs. The preview matches
  blocks by id: missing in base = added, missing in target = removed (shown where it was), otherwise word-diffed.
- **Restore** sends ordinary ops (text diffs, delete/restore, set, moves) that turn the current document into the
  snapshot, prefixed with a `mark` op, through the normal sync path. History is never rewritten and locked
  clauses are left as they are.

## Audit chain (E4)

Each event is appended to the document's chain inside the same transaction as the change, while the row lock is
held, so the chain can't fork:

```
entry_hash(n) = SHA-256(canonical{ document_id, seq=n, event_type, actor_id, payload, recorded_at,
                                   prev_hash = entry_hash(n-1) })
signature(n)  = Ed25519(entry_hash(n))
```

`canonical()` is JSON with sorted keys. `documents.audit_seq` / `audit_head` record the tip.

`verifyDocument` runs four checks:
1. **Chain:** sequence numbers have no gaps, each `prev_hash` links, each hash recomputes, the tip matches the
   document. Catches modified, deleted, inserted, re-ordered and truncated entries.
2. **Signatures:** every entry verifies with the public key, so recomputing hashes after tampering doesn't help.
3. **Edit log:** every `operations` row decrypts, matches its `ops_hash`, and matches the signed `edit` entry.
4. **Content:** replaying the signed history reproduces the stored blocks (text, type, order, review state).

`/audit/export` returns the verification result, members, content, decisions and the full chain as HTML or JSON.
The JSON report is itself hashed and signed, so it can be checked offline with the included public key.

## Algorithms by file

| File | Technique |
|---|---|
| `e1-concurrent-edit/ot.js` | OT `transform` (TP1), `compose`, `transformIndex`, prefix/suffix diff |
| `e1-concurrent-edit/document-model.js` | block list with tombstones, op validation and lock rules, op compaction |
| `e1-concurrent-edit/sync-client.js` | optimistic apply, debounced batching, rebase |
| `e1-concurrent-edit/sequencer.js` | promise-queue mutex, transform against concurrent revisions, de-duplication |
| `e1-concurrent-edit/word-diff.js` | word-level LCS |
| `e2-review-store/` | transactions, row lock + optimistic revision check, history replay and milestone clustering |
| `e3-sync-transport/` | WebSocket protocol, ordered broadcast, replay on reconnect, RBAC, TLS |
| `e4-crypto-audit/` | scrypt, AES-256-GCM with AAD, SHA-256, Ed25519, canonical JSON, hash-chain verification |
| `public/legal.js` | one-pass legal numbering (1. / 1.1 / (a) / A.) |
