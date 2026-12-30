import { readFile } from 'node:fs/promises';
import { GoogleAuth } from 'google-auth-library';
import { Pool } from 'pg';
import { createGoogleRunBookWriter, docsWriteScope } from './write-google.js';
import { createRunBookWriteJournal } from './write-journal.js';
import { triggerRunBookWrite } from './write-trigger.js';

async function main() {
  const [mode, operationId, ownerRef, payloadRef] = process.argv.slice(2);
  const project = process.env.DRB_WRITE_TEST_PROJECT_ID;
  const volumeId = process.env.DRB_WRITE_VOLUME_ID;
  const tabId = process.env.DRB_WRITE_TAB_ID;
  const database = process.env.DRB_WRITE_DATABASE_URL;
  const caFile = process.env.DRB_WRITE_DATABASE_CA_FILE;
  const credentials = process.env.DRB_WRITE_GOOGLE_CREDENTIALS_FILE;
  if (process.env.DRB_WRITE_MODE !== 'test' || !project || !/^[a-z0-9]{20}$/.test(project) || !database || !caFile) {
    throw new Error('Explicit Test writer configuration required');
  }
  const url = new URL(database);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== `db.${project}.supabase.co`
    || decodeURIComponent(url.username) !== 'comind_runbook_write_test'
    || url.pathname !== '/postgres' || url.search || url.hash) throw new Error('Test database binding mismatch');
  const ca = await readFile(caFile, 'utf8');
  const pool = new Pool({
    connectionString: database, ssl: { ca, rejectUnauthorized: true }, max: 1,
    connectionTimeoutMillis: 5_000, statement_timeout: 5_000, query_timeout: 6_000,
  });
  try {
    const role = await pool.query<{ ok: boolean }>(
      `SELECT current_user='comind_runbook_write_test' AND NOT
         (rolsuper OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS ok
       FROM pg_roles WHERE rolname=current_user`,
    );
    if (!role.rows[0]?.ok) throw new Error('Test writer role mismatch');
    if (mode === 'list') {
      const pending = await pool.query(
        `SELECT operation_id, owner_ref, payload_ref, state, reason, first_failure, provider_status, attempts, opened_at, updated_at
          FROM comind_drb_write_test.operations
          WHERE state <> 'resolved' ORDER BY opened_at, operation_id LIMIT 101`,
      );
      console.log(JSON.stringify({ unresolved: pending.rows.slice(0, 100), more: pending.rows.length > 100 }));
      return;
    }
    if ((mode !== 'append' && mode !== 'retry' && mode !== 'reconcile')
      || !operationId || !ownerRef || !payloadRef || !volumeId || !tabId || !credentials) {
      throw new Error('RunBook operation and Test writer binding required');
    }
    const input: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 65_536) throw new Error('RunBook input too large');
      input.push(bytes);
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(input));
    const auth = new GoogleAuth({ keyFilename: credentials, scopes: [docsWriteScope] });
    const provider = createGoogleRunBookWriter(volumeId, tabId, async () => (await auth.getAccessToken()) ?? null);
    const result = await triggerRunBookWrite({ mode, operationId, ownerRef, payloadRef, volumeId, tabId, text },
      provider, createRunBookWriteJournal(pool));
    console.log(JSON.stringify({ operationId, ...result }));
    if (result.state !== 'saved' && result.state !== 'reconciled') process.exitCode = 2;
  } finally {
    await pool.end();
  }
}

main().catch(() => {
  console.error('RunBook Test writer could not complete. Inspect the pending journal before replaying.');
  process.exitCode = 1;
});
