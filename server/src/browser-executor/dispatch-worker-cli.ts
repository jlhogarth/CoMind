import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import type { QueryFunction } from '../db.js';
import { AED_CRP_TEST_RAILWAY_PROJECT, AED_CRP_TEST_RAILWAY_ENVIRONMENT } from '../return-protocol/hosted-test-host.js';
import { createPlaywrightChatgptHandoffDriver } from './chatgpt-handoff.js';
import { acquireChatgptProfileLock } from './chatgpt-profile-lock.js';
import { captureOrigin, readProfileTurn } from './capture-origin.js';
import { dispatchInput, runCbeDispatch } from './dispatch-worker.js';

async function main() {
  if (process.env.CBE_DISPATCH_TEST_ONLY !== 'true') throw new Error('test_mode_required');
  const capture = process.argv[4] === '--capture-origin';
  if (process.argv.length !== (capture ? 5 : 4)) throw new Error('invalid_mode');
  const input = dispatchInput.parse({
    workKey: process.argv[2], eventId: process.argv[3], workerId: process.env.CBE_WORKER_ID,
  });
  const connectionString = process.env.CBE_TEST_DATABASE_URL?.trim();
  const profileDir = process.env.CBE_PROFILE_DIR?.trim();
  if (!connectionString || !profileDir || !isAbsolute(profileDir)) throw new Error('configuration_missing');

  // Never fall back to the API server's general DATABASE_URL. Railway identity
  // is supplied by the platform. The local option is an isolated fixture DB.
  const url = new URL(connectionString);
  const railwayTest = url.hostname.endsWith('.railway.internal') && url.pathname === '/railway'
    && process.env.RAILWAY_PROJECT_ID === AED_CRP_TEST_RAILWAY_PROJECT
    && process.env.RAILWAY_ENVIRONMENT_ID === AED_CRP_TEST_RAILWAY_ENVIRONMENT;
  const localTest = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    && url.pathname === '/comind_cbe_test';
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !(railwayTest || localTest)
      || url.searchParams.has('host') || url.searchParams.has('dbname') || url.hash) {
    throw new Error('isolated_test_database_required');
  }
  const realProfile = await realpath(profileDir);
  const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), '../../..'));
  const fromRoot = relative(root, realProfile);
  if (fromRoot === '' || (!fromRoot.startsWith('../') && !isAbsolute(fromRoot))) {
    throw new Error('profile_must_be_external');
  }

  const lock = await acquireChatgptProfileLock(realProfile);
  if (!lock.acquired) throw new Error('profile_busy');
  const pool = new Pool({ connectionString, max: 2, connectionTimeoutMillis: 4000, statement_timeout: 8000 });
  const query: QueryFunction = async <Row>(sql: string, params?: any[]) => {
    const result = await pool.query(sql, params);
    return { rows: result.rows as Row[] };
  };

  try {
    const database = (await query<{ database_name: string }>(
      'SELECT current_database() AS database_name'
    )).rows[0]?.database_name;
    if (database !== url.pathname.slice(1)) throw new Error('database_identity_mismatch');
    if (capture) {
      const receipt = await captureOrigin(pool, input.workKey, input.eventId,
        target => readProfileTurn(realProfile, target));
      console.log(JSON.stringify({status: 'ORIGIN_CAPTURED', ...receipt, wakeAuthorized:false}));
      return;
    }
    const result = await runCbeDispatch(input, {
      query,
      async transaction(run) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const output = await run(async <Row>(sql: string, params?: any[]) => {
            const result = await client.query(sql, params);
            return { rows: result.rows as Row[] };
          });
          await client.query('COMMIT');
          return output;
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw error;
        } finally {
          client.release();
        }
      },
      driverFactory: beforeSubmit => createPlaywrightChatgptHandoffDriver({
        persistentContextDir: realProfile, headless: process.env.CBE_HEADLESS !== 'false', beforeSubmit,
      }),
    });
    console.log(JSON.stringify(result));
    process.exitCode = ['RETURNED', 'ALREADY_RECORDED'].includes(result.status) ? 0 : 2;
  } finally {
    try { await pool.end(); } finally { await lock.handle.release(); }
  }
}

await main().catch(() => {
  // Dependency errors can embed SQL, URLs or capability values.
  console.log(JSON.stringify({ status: 'BLOCKED', reason: 'worker_configuration_or_dependency_error' }));
  process.exitCode = 2;
});
