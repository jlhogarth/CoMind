import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { agentsClient, postgresStore, readCoverage, serveSession } from '../scripts/conversation-manager-runner.mjs';

const agent = 'agent_6b150198499c8191898a85340796a8fe';
const sessionId = 'sess_fixture';
const action = { type: 'function_call', name: 'record_monitor_gap', turn_id: 'turn_fixture',
  call_id: 'call_fixture', arguments: { source: 'aed_test' } };
const pending = () => ({ id: sessionId, agent: { id: agent }, status: 'requires_action',
  spend_control: { limit: 25, consumed: 5 }, required_actions: [action] });

const sourceSql = await readFile(new URL('../../db/operations/conversation_manager_test_source.sql', import.meta.url), 'utf8');
const sourceProof = await readFile(new URL('../../db/verification/conversation_manager_test_source.sql', import.meta.url), 'utf8');
const runnerProof = await readFile(new URL('../../db/verification/conversation_manager_test_runner.sql', import.meta.url), 'utf8');
const runnerSql = await readFile(new URL('../../db/operations/conversation_manager_test_runner.sql', import.meta.url), 'utf8');

async function fixture(t) {
  const source = new PGlite();
  const db = new PGlite();
  t.after(async () => { await source.close(); await db.close(); });
  await source.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA comind_pm;
    CREATE TABLE comind_pm.pm_aed_monitor_execution (event_count int, last_at timestamptz, created_at timestamptz);
    INSERT INTO comind_pm.pm_aed_monitor_execution VALUES (7, now() - interval '2 days', now());
  `);
  await source.exec(sourceSql);
  await source.exec(sourceSql);
  await source.exec(sourceProof);
  await source.exec('SET ROLE comind_conversation_manager_reader');
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
  await db.exec(runnerSql);
  await db.exec(runnerSql);
  await db.query(`INSERT INTO comind_manager_test.enrollment
    VALUES ($1,$2,now() + interval '10 minutes', 2, true),
           ('sess_revoked',$2,now() + interval '10 minutes', 2, false),
           ('sess_lapsed',$2,now() - interval '1 minute', 2, true),
           ('sess_other','agent_other',now() + interval '10 minutes', 2, true)`, [sessionId, agent]);
  await db.exec(runnerProof);
  await db.exec('SET ROLE comind_conversation_manager_worker');
  const connection = {
    async query(sql, values) {
      const result = await db.query(sql, values);
      return { rows: result.rows, rowCount: result.rows.length || result.affectedRows };
    },
  };
  return { source, db, store: postgresStore(connection), connection, loadEvidence: () => readCoverage(source) };
}

test('minimized AED coverage can read the verified projection while the reader cannot access the source table', async t => {
  const { source, loadEvidence } = await fixture(t);
  const result = await loadEvidence();
  assert.equal(result.environment, 'Test');
  assert.equal(result.execution_count, 1);
  assert.equal(result.event_count, 7);
  assert.equal(result.evidence_state, 'event_evidence_aging');
  assert.equal(result.active_runner, 'unverified');
  assert.ok(Date.parse(result.observed_at) > Date.parse(result.latest_source_event_at));
  await assert.rejects(source.query('SELECT * FROM comind_pm.pm_aed_monitor_execution'), /permission denied/);
});

test('a lost response and replacement worker reconcile the same queued result without a duplicate database write', async t => {
  const { connection, db, store, loadEvidence } = await fixture(t);
  let visible = pending();
  let submissions = 0;
  const client = {
    async retrieve() { return visible; },
    async submit(_session, _turn, _call, result) {
      ++submissions;
      assert.equal(JSON.parse(result.output).finding, 'event_evidence_aging');
      visible = { ...visible, status: 'idle', required_actions: [] };
      throw new Error('transport failed after provider acceptance');
    },
  };
  const options = { client, store, sessionId, loadEvidence, canRun: () => true };
  await assert.rejects(serveSession(options), /transport failed/);
  await serveSession({ ...options, store: postgresStore(connection) });
  assert.equal(submissions, 1);
  await db.exec('RESET ROLE');
  const { rows: [row] } = await db.query(`SELECT count(*)::int AS count, max(delivery_state) AS state,
    max(submission_attempts) AS attempts FROM comind_manager_test.function_receipt`);
  assert.deepEqual(row, { count: 1, state: 'cleared_without_receipt', attempts: 1 });
  assert.equal((await db.query('SELECT * FROM comind_manager_test.monitor_gap')).rows.length, 1);
});

test('funding, revoked or wrong session, shutdown, and bounded retries fail closed', async t => {
  const { db, store, loadEvidence } = await fixture(t);
  let submissions = 0;
  let retrievals = 0;
  let visible = pending();
  const client = {
    async retrieve() { ++retrievals; return visible; },
    async submit() { ++submissions; throw new Error('network unavailable'); },
  };
  for (const scope of ['sess_revoked', 'sess_other', 'sess_lapsed', 'sess_missing']) {
    await serveSession({ client, store, loadEvidence, sessionId: scope, canRun: () => true });
  }
  await serveSession({ client, store, loadEvidence, sessionId, canRun: () => false });
  assert.equal(retrievals, 0);
  const options = { client, store, loadEvidence, sessionId, canRun: () => true };
  visible = { ...pending(), spend_control: { limit: null, consumed: null } };
  await serveSession(options);
  assert.equal(submissions, 0);
  visible = pending();
  await assert.rejects(serveSession(options), /network unavailable/);
  await assert.rejects(serveSession(options), /network unavailable/);
  await serveSession(options);
  assert.equal(submissions, 2);
  await assert.rejects(db.query('UPDATE comind_manager_test.enrollment SET enabled=true'), /permission denied/);
  await assert.rejects(db.query('DELETE FROM comind_manager_test.function_receipt'), /permission denied/);
  await assert.rejects(db.query("UPDATE comind_manager_test.function_receipt SET result='{}'"), /permission denied/);
  assert.equal((await db.query('SELECT submission_attempts FROM comind_manager_test.function_receipt')).rows[0].submission_attempts, 2);
});

test('coverage result is submitted by exact provider call and turn IDs under a stable idempotency header', async t => {
  const { db, store, loadEvidence } = await fixture(t);
  const coverage = { ...action, call_id: 'exec_fixture', name: 'get_monitor_coverage',
    arguments: { surface: 'all', detail: 'summary' } };
  const requests = [];
  const client = agentsClient({
    apiKey: 'test-only',
    fetcher: async (url, request) => {
      requests.push({ url, request });
      return request.method === 'POST' ? new Response(null, { status: 204 })
        : Response.json({ ...pending(), required_actions: [coverage] });
    },
  });
  await serveSession({ client, store, loadEvidence, sessionId, canRun: () => true });
  await serveSession({ client, store, loadEvidence, sessionId, canRun: () => true });
  const posts = requests.filter(({ request }) => request.method === 'POST');
  assert.equal(posts.length, 1);
  assert.ok(posts[0].url.endsWith('/' + sessionId + '/events'));
  assert.match(posts[0].request.headers['Idempotency-Key'], /^comind-manager-[a-f0-9]{64}$/);
  const { events: [result] } = JSON.parse(posts[0].request.body);
  assert.equal(result.type, 'agent.session.input.tool_result');
  assert.equal(result.call_id, coverage.call_id);
  assert.equal(result.turn_id, coverage.turn_id);
  assert.equal(JSON.parse(result.output).comind_test_coverage.event_count, 7);
  assert.equal((await db.query('SELECT delivery_state FROM comind_manager_test.function_receipt')).rows[0].delivery_state, 'submitted');
});
