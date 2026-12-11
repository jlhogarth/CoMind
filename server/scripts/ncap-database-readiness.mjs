import assert from 'node:assert/strict';
import { openTestDatabase } from './ncap-test-database.mjs';

let database;
let closePool;
try {
  database = await openTestDatabase(process.env.SUPABASE_SESSION_DATABASE_URL);
  process.env.DATABASE_URL = database.url;
  process.env.ASSISTANT_PROVIDER = 'disabled';
  process.env.ASSISTANT_QUALITY_GATE = 'disabled';
  const db = await import('../dist/db.js');
  closePool = db.closePool;
  const { rows } = await db.query(`
    SELECT current_database() = 'postgres' AND
      to_regprocedure('comind.cm_ncap_admit_test_request(uuid,text,text,text,text,numeric,bigint,bigint,integer,text,text)') IS NOT NULL AND
      to_regprocedure('comind.cm_ncap_recover_test_settlements(uuid,integer)') IS NOT NULL AND
      has_table_privilege(current_user,'comind.cm_ncap_test_control','SELECT') AS ready`);
  assert.equal(rows[0]?.ready, true);
  console.log('NCAP Test database verified with pinned CA and verify-full. Catalog only. No provider request.');
} catch (error) {
  console.error('NCAP Test database verification failed:', error?.code ?? 'verification_failed');
  process.exitCode = 1;
} finally {
  try { await closePool?.(); } finally { await database?.cleanup(); }
}
