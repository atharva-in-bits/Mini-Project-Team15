// Creates the database from DATABASE_URL and applies db/schema.sql.
//   npm run db:setup   create if missing
//   npm run db:reset   drop and recreate (deletes all data)
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';

const reset = process.argv.includes('--reset');
const dbUrl = new URL(process.env.DATABASE_URL || 'postgres://postgres@localhost:5432/stratum_editor');
const dbName = decodeURIComponent(dbUrl.pathname.slice(1));

const adminUrl = new URL(dbUrl);
adminUrl.pathname = '/postgres';

const quoteIdent = (name) => `"${name.replace(/"/g, '""')}"`;

const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();

if (reset) {
  await admin.query(`DROP DATABASE IF EXISTS ${quoteIdent(dbName)} WITH (FORCE)`);
  console.log(`dropped database ${dbName}`);
}

const { rowCount: dbExists } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
let created = false;
if (!dbExists) {
  await admin.query(`CREATE DATABASE ${quoteIdent(dbName)}`);
  created = true;
  console.log(`created database ${dbName}`);
}
await admin.end();

const db = new pg.Client({ connectionString: dbUrl.toString() });
await db.connect();

const { rowCount: hasSchema } = await db.query(`SELECT 1 FROM information_schema.tables WHERE table_name = 'audit_log'`);
if (created || !hasSchema) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  await db.query(fs.readFileSync(path.join(scriptDir, '..', 'db', 'schema.sql'), 'utf8'));
  console.log(`schema applied to ${dbName}`);
} else {
  console.log(`schema already present in ${dbName} (use npm run db:reset to recreate)`);
}

await db.query(`
  ALTER TABLE blocks DROP CONSTRAINT IF EXISTS blocks_type_check;
  ALTER TABLE blocks ADD CONSTRAINT blocks_type_check CHECK (type IN ('paragraph','heading_1','heading_2','heading_3',
    'bulleted_list','numbered_list','to_do','quote','callout','code','divider','recital','definition','sub_clause','signature'));
`);
await db.query(`
CREATE TABLE IF NOT EXISTS document_version_names (
  document_id  uuid NOT NULL REFERENCES documents(id),
  revision     bigint NOT NULL,
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  user_id      uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, revision)
);
`);
console.log('migrations applied (legal block types, named versions)');
await db.end();
