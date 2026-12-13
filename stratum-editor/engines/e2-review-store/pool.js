// E2: PostgreSQL pool and transaction helper.
// Each committed batch is one transaction: documents -> operations -> blocks ->
// block_versions -> review_decisions -> audit_log. A failure leaves nothing half-written.
import pg from 'pg';
import 'dotenv/config';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://postgres@localhost:5432/stratum_editor',
});

// Test hook: stage where persistBatch fails. kind 'throw' = app error,
// kind 'kill' = DB connection terminated mid-transaction.
export const faults = { at: null, kind: 'throw' };

export async function maybeFail(stage, client) {
  if (faults.at !== stage) return;
  if (faults.kind === 'kill') await client.query('SELECT pg_terminate_backend(pg_backend_pid())');
  throw new Error(`injected failure at ${stage}`);
}

pool.on('error', (err) => console.warn('postgres connection lost:', err.message));

export async function tx(fn) {
  const client = await pool.connect();
  let connectionBroken = false;
  const onError = () => { connectionBroken = true; };
  client.on('error', onError);

  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    // if the connection died, PostgreSQL has already rolled back
    await client.query('ROLLBACK').catch(() => { connectionBroken = true; });
    throw err;
  } finally {
    client.off('error', onError);
    // release(true) discards a broken connection
    client.release(connectionBroken || undefined);
  }
}

export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
