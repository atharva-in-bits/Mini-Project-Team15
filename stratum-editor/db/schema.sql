-- Stratum Legal-Vault schema (PostgreSQL 13+).
--
--   users / sessions     scrypt password hashes, hashed session tokens
--   documents / members  documents and per-document roles (owner, editor, reviewer, viewer)
--   blocks               block rows, text AES-256-GCM encrypted at rest
--   block_versions       every committed change of a block (who, when, content hash)
--   review_decisions     E2: submit / approve / reject / reopen, bound to a content hash
--   operations           E1: server-ordered edit log
--   audit_log            E4: append-only, hash-chained, Ed25519-signed event log

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username       text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9_.-]{3,32}$'),
  name           text NOT NULL,
  color          text NOT NULL,
  password_hash  text NOT NULL,                       -- scrypt$N$r$p$salt$hash
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,                       -- sha256 of the cookie token
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title          text NOT NULL DEFAULT '',
  content        uuid[] NOT NULL DEFAULT '{}',        -- ordered block ids (incl. tombstones)
  revision       bigint NOT NULL DEFAULT 0,           -- number of committed edit batches
  initial_state  jsonb NOT NULL,                      -- state at revision 0 (for version replay)
  archived       boolean NOT NULL DEFAULT false,      -- documents are archived, never deleted (audit)
  audit_seq      bigint NOT NULL DEFAULT 0,           -- last audit entry (chain head)
  audit_head     text,
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE document_members (
  document_id  uuid NOT NULL REFERENCES documents(id),
  user_id      uuid NOT NULL REFERENCES users(id),
  role         text NOT NULL CHECK (role IN ('owner','editor','reviewer','viewer')),
  added_by     uuid REFERENCES users(id),
  added_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, user_id)
);

CREATE TABLE blocks (
  id              uuid PRIMARY KEY,
  document_id     uuid NOT NULL REFERENCES documents(id),
  type            text NOT NULL CONSTRAINT blocks_type_check CHECK (type IN ('paragraph','heading_1','heading_2','heading_3',
                    'bulleted_list','numbered_list','to_do','quote','callout','code','divider',
                    'recital','definition','sub_clause','signature')),
  text            text NOT NULL DEFAULT '',            -- plaintext (only when encryption is off)
  text_enc        text,                                -- AES-256-GCM ciphertext of the text
  props           jsonb NOT NULL DEFAULT '{}'::jsonb,
  deleted         boolean NOT NULL DEFAULT false,
  review_status   text NOT NULL DEFAULT 'draft'
                    CHECK (review_status IN ('draft','under_review','approved','rejected')),
  review_hash     text,                                -- sha256 of the exact content under review / approved
  locked_by       uuid REFERENCES users(id),
  locked_at       timestamptz,
  review_meta     jsonb NOT NULL DEFAULT '{"status":"draft"}'::jsonb,  -- who/when/comment of the last decision
  version         integer NOT NULL DEFAULT 1,
  created_by      uuid REFERENCES users(id),
  last_edited_by  uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- a locked block always carries the hash of the content it was locked with
  CHECK (review_status NOT IN ('under_review','approved') OR review_hash IS NOT NULL)
);
CREATE INDEX blocks_document_idx ON blocks(document_id);

CREATE TABLE block_versions (
  id            bigserial PRIMARY KEY,
  block_id      uuid NOT NULL REFERENCES blocks(id),
  document_id   uuid NOT NULL REFERENCES documents(id),
  revision      bigint NOT NULL,
  version       integer NOT NULL,
  actor_id      uuid REFERENCES users(id),
  type          text NOT NULL,
  review_status text NOT NULL,
  deleted       boolean NOT NULL,
  content_hash  text NOT NULL,                         -- sha256 of the block text at this version
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (block_id, version)
);

CREATE TABLE review_decisions (
  id            bigserial PRIMARY KEY,
  document_id   uuid NOT NULL REFERENCES documents(id),
  block_id      uuid NOT NULL REFERENCES blocks(id),
  revision      bigint NOT NULL,
  action        text NOT NULL CHECK (action IN ('submit','approve','reject','reopen')),
  actor_id      uuid NOT NULL REFERENCES users(id),
  content_hash  text NOT NULL,
  comment       text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE operations (
  document_id  uuid NOT NULL REFERENCES documents(id),
  revision     bigint NOT NULL,
  client_id    text NOT NULL,
  client_seq   integer NOT NULL,
  user_id      uuid REFERENCES users(id),
  ops          jsonb,                                  -- plaintext ops (encryption off)
  ops_enc      text,                                   -- AES-256-GCM ciphertext of the ops
  ops_hash     text NOT NULL,                          -- sha256 of canonical ops (also in the audit log)
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, revision),
  UNIQUE (document_id, client_id, client_seq)
);

CREATE TABLE audit_log (
  document_id  uuid NOT NULL REFERENCES documents(id),
  seq          bigint NOT NULL,                        -- 1, 2, 3 … per document, no gaps
  event_type   text NOT NULL,
  actor_id     uuid REFERENCES users(id),
  payload      jsonb NOT NULL,
  recorded_at  text NOT NULL,                          -- ISO timestamp exactly as hashed
  prev_hash    text NOT NULL,                          -- entry_hash of seq-1 (64 zeros for seq 1)
  entry_hash   text NOT NULL,                          -- sha256(canonical entry incl. prev_hash)
  signature    text NOT NULL,                          -- Ed25519 signature of entry_hash (base64)
  key_id       text NOT NULL,                          -- fingerprint of the signing public key
  PRIMARY KEY (document_id, seq)
);

-- Named versions ("Draft v1", "Client ready")
CREATE TABLE IF NOT EXISTS document_version_names (
  document_id  uuid NOT NULL REFERENCES documents(id),
  revision     bigint NOT NULL,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  user_id      uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, revision)
);

-- Append-only tables. A superuser can still disable the triggers; the hash chain detects that.
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER operations_append_only BEFORE UPDATE OR DELETE ON operations
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER review_decisions_append_only BEFORE UPDATE OR DELETE ON review_decisions
  FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Views ---------------------------------------------------------------------------
CREATE VIEW document_blocks AS
SELECT d.id AS document_id, d.title, o.pos AS position, b.id AS block_id, b.type,
       CASE WHEN b.text_enc IS NOT NULL THEN '[AES-GCM encrypted]' ELSE b.text END AS text,
       b.review_status, b.version, b.updated_at
FROM documents d
CROSS JOIN LATERAL unnest(d.content) WITH ORDINALITY AS o(block_id, pos)
JOIN blocks b ON b.id = o.block_id AND NOT b.deleted
WHERE NOT d.archived;

CREATE VIEW document_access AS
SELECT d.title, u.username, u.name, m.role, m.added_at
FROM document_members m JOIN documents d ON d.id = m.document_id JOIN users u ON u.id = m.user_id;
