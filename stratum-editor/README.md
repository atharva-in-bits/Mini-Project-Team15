# Stratum Legal-Vault

Team 15. A block-based, real-time collaborative editor for legal documents, built around four engines:

- **E1 Concurrent editing:** character-level OT with a single server sequencer, so all replicas converge.
- **E2 Review store:** a block submitted for review is locked until a reviewer approves or rejects that exact
  content (by SHA-256). Every edit, lock and decision is one PostgreSQL transaction.
- **E3 Sync and transport:** WebSocket sync, REST API, roles, TLS.
- **E4 Audit:** every change is recorded in a hash-chained, Ed25519-signed, append-only log that can be verified
  and exported. Block text and the edit log are AES-256-GCM encrypted at rest.

Academic prototype with demonstration keys; not a certified e-signature system.

## Running

```bash
npm install
cp .env.example .env     # set DATABASE_URL
npm run db:setup         # create the database and schema
npm run tls:cert         # optional: self-signed cert for HTTPS/WSS on :3443
npm start                # http://localhost:3000
```

To try it with two people, use a normal and a private window. Register two users, share the document with the
second one as **reviewer**, submit a clause from the ⋮⋮ block menu, and approve it from the reviewer's **Reviews**
panel. **Integrity → Verify integrity** checks the audit chain; the export buttons download a signed report.

## Requirements map

| Req | What | Where |
|---|---|---|
| FR-01 | Documents made of blocks (paragraphs, headings, clauses, sub-clauses, recitals, definitions, lists, signatures, ...) | `e2-review-store/documents.js`, `public/` |
| FR-02 | Concurrent editing with OT, server as the single sequencer | `e1-concurrent-edit/ot.js`, `document-model.js`, `sequencer.js` |
| FR-03 | Submitting a block locks it; edits, format changes and deletes are rejected for everyone | `document-model.js` (`authorizeOp`, `transformOp`) |
| FR-04 | Only reviewers approve / reject, quoting the locked content hash. Rejected blocks return to draft; owners can reopen | `document-model.js`, `sequencer.js` |
| FR-05 | One transaction per batch: documents → operations → blocks → block_versions → review_decisions → audit_log | `e2-review-store/persist.js` |
| FR-06 | History with milestones, named versions, whole-document preview at any revision, per-block versions | `e2-review-store/history.js`, `public/js/history.js` |
| FR-07 | Ordered broadcast, presence and live cursors, reconnect with replay, de-duplication | `e3-sync-transport/ws-server.js`, `sync-client.js` |
| FR-08 | scrypt passwords, httpOnly session cookies, owner / editor / reviewer / viewer enforced server-side | `document-model.js` (`PERMISSIONS`), `e3-sync-transport/` |
| FR-09 | Signed hash-chained audit log, verification, HTML / signed JSON export | `e4-crypto-audit/` |
| NFR-07 | AES-256-GCM at rest (bound to the row), TLS 1.2+, HSTS, CSP, SameSite=Strict, WebSocket Origin check | `e4-crypto-audit/crypto.js`, `e3-sync-transport/` |

| Action | Owner | Editor | Reviewer | Viewer |
|---|:-:|:-:|:-:|:-:|
| Read | ✔ | ✔ | ✔ | ✔ |
| Edit | ✔ | ✔ | — | — |
| Submit for review | ✔ | ✔ | — | — |
| Approve / reject | — | — | ✔ | — |
| Reopen a locked block | ✔ | — | — | — |
| Manage access, archive | ✔ | — | — | — |
| Verify / export audit | ✔ | ✔ | ✔ | — |

## How it works

[docs/PIPELINE.md](docs/PIPELINE.md) covers the edit pipeline, OT, persistence, review locking, version history and
the audit chain. Per-engine file lists are in [engines/README.md](engines/README.md).

## Inspecting the database

```sql
SELECT * FROM document_access;    -- who has which role
SELECT * FROM document_blocks;    -- blocks in order (text shows as [AES-GCM encrypted])
SELECT seq, event_type, entry_hash, prev_hash FROM audit_log ORDER BY document_id, seq;
DELETE FROM audit_log;            -- fails: append-only
```

`npm run db:show` prints every document with decrypted text and its verification result.
`ENCRYPT_AT_REST=false` in `.env` stores plain text instead.

## Tests

| Command | Covers |
|---|---|
| `npm test` | TP1 on 5,000 random cases; 10 clients × 1,000 random ops converge, also with concurrent review actions; no lost edits; 32 injected crashes leave no partial state (NFR-05); 16/16 tampering attacks detected (NFR-06); encryption at rest (NFR-07) |
| `npm run check:e2e` | 30 acceptance checks for FR-01 to FR-09 against a running server |
| `npm run check:reconnect` | offline edits replay and converge after reconnecting (NFR-04) |

## Layout

```
engines/e1-concurrent-edit/  ot, document-model, sync-client, sequencer, word-diff   (shared with the browser)
engines/e2-review-store/     pool, accounts, documents, persist, history
engines/e3-sync-transport/   server, http-api, ws-server, http-util
engines/e4-crypto-audit/     crypto, audit-chain, audit-report
public/app.js                client entry point
public/js/                   client modules: state, util, dom, sidebar, connection, render,
                             editor, menus, review, panel, history
public/legal.js              clause library, templates and legal numbering
db/schema.sql                tables, append-only triggers, views
```

Suggested reading order: `ot.js`,
`document-model.js`, `sync-client.js` / `sequencer.js`, `persist.js`, `audit-chain.js`, `ws-server.js`.

`keys/` holds `data.key` (AES) and the Ed25519 audit key pair. Back them up: without `data.key` stored text
can't be decrypted. Never commit or share `keys/`, `certs/` or `.env`.

## Known issues

- If someone merges a block into the one above at the exact moment another user locks that upper block, the
  text change is dropped but the lower block is still deleted. The UI prevents merging into an already locked
  block, so this needs an exact race.
- The e2e check "FR-06 version history lists who changed what" fails: it expects `/history` to return an array,
  but the endpoint returns `{ revision, milestones, names, created }`.
- In the side panel, a slow Reviews or Share refresh can finish after you switch tabs and draw over the new tab.
