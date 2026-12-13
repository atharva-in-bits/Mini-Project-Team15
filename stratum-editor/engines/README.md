# Engines

| Engine | Folder | Owner | Course | Responsibility |
|---|---|---|---|---|
| **E1** Concurrent Edit Resolution | `e1-concurrent-edit/` | Atharva | DSA / DAA | merge concurrent edits so every replica converges |
| **E2** Transactional Review & Version Store | `e2-review-store/` | Pruthvi | DBMS | ACID storage, clause review locks, versions & history |
| **E3** Real-Time Sync & Secure Transport | `e3-sync-transport/` | Varun | CN | WebSocket sync, REST API, auth, TLS |
| **E4** Concurrency-Controlled Cryptographic Audit | `e4-crypto-audit/` | Sai | OS + Crypto | encryption, signed hash-chained audit, verification |

Dependency direction: **E3 → E2 → E4**, and all of them → **E1** (the shared document model).
`server/index.js` only calls `e3-sync-transport/server.js → start()`.
The browser loads only `e1-concurrent-edit/{ot, document-model, sync-client, word-diff}.js` (served at `/e1/`).

## E1 — `e1-concurrent-edit/`
| File | What it does | Algorithms |
|---|---|---|
| `ot.js` | text operations | Operational Transformation `transform` (TP1), `compose`, `transformIndex`, prefix/suffix diff `fromDiff` |
| `document-model.js` | blocks, ops, roles, lock rules | block list with **tombstones**, op application, `transformOps` (drop edits on newly locked blocks, first review decision wins), `compactOps` |
| `sync-client.js` | browser sync state machine | optimistic apply + **rebase** (`confirmed / sent / pending`), **debounce** (500 ms, max-wait 2 s) |
| `sequencer.js` | server ordering per document | **promise-queue mutex**, transform against concurrent revisions, de-dup by `(clientId, seq)` |
| `word-diff.js` | version diffs | **word-level LCS** (dynamic programming) |

## E2 — `e2-review-store/`
| File | What it does | Algorithms |
|---|---|---|
| `pool.js` | connection pool, `tx()` | **ACID transaction** wrapper, rollback on error or dead connection, fault injection |
| `accounts.js` | users, sessions | scrypt verify, hashed session tokens |
| `documents.js` | documents, members, loading | role lookup, decrypt-on-load |
| `persist.js` | one revision = one transaction | **row lock + optimistic revision check**, block versions, review decisions |
| `history.js` | history, named versions, snapshots | full **replay**, **milestone clustering** (same author, 10-min gap), word deltas |

## E3 — `e3-sync-transport/`
| File | What it does | Algorithms |
|---|---|---|
| `ws-server.js` | WebSocket channel | **ordered broadcast** by revision, **replay on reconnect**, presence, Origin + cookie auth |
| `http-api.js` | REST endpoints | **RBAC** checks (owner / editor / reviewer / viewer), CSP / HSTS headers |
| `http-util.js` | helpers | cookie parsing, error mapping, TLS config |
| `server.js` | start HTTP + HTTPS/WSS | **TLS 1.2+** |

## E4 — `e4-crypto-audit/`
| File | What it does | Algorithms |
|---|---|---|
| `crypto.js` | primitives | **AES-256-GCM** (with associated data), **SHA-256**, **Ed25519**, **scrypt**, canonical JSON |
| `audit-chain.js` | append & verify | **hash chain** (`prev_hash`), signature check, edit-log cross-check, **history replay** comparison |
| `audit-report.js` | printable report | — |

## Tests
`npm run test:e1` · `test:e2` · `test:e3` · `test:e4` · `npm test` (all)
