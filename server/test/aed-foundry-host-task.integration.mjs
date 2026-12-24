import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import {
  FOUNDRY_HOST_DB_ROLE, hostedFoundryConfiguration, hostedFoundryDeadline, hostedFoundryWorkflowId,
} from '../dist/aed-temporal/foundry-host-config.js';
import {
  executeHostedFoundryTestTask, verifyHostedFoundryAdmission, verifyHostedFoundryDatabase,
} from '../dist/aed-temporal/foundry-host-task.js';
import { createFoundryLifecycleFixture } from './support/foundry-lifecycle-fixture.mjs';

const address = new URL(process.env.FOUNDRY_HOST_TEST_LOOPBACK_DATABASE_URL ?? '');
assert.equal(process.env.FOUNDRY_TEST_ONLY, 'true');
assert.equal(address.protocol, 'postgresql:');
assert.equal(address.hostname, '127.0.0.1');
assert.equal(address.pathname, '/postgres');
assert.equal(address.username, 'postgres');
assert.equal(address.search + address.hash, '');
const admin = new pg.Pool({ connectionString: address.toString(), max: 3 });
const query = (sql, params) => admin.query(sql, params);
const one = async (sql, params) => {
  const { rows } = await query(sql, params);
  assert.equal(rows.length, 1);
  return rows[0];
};
let runner;
try {
  assert.equal((await one(`SELECT current_database() = 'postgres' AND
    current_setting('server_version_num')::int / 10000 = 17 AS isolated`)).isolated, true);
  const fixture = await createFoundryLifecycleFixture(query, 'hosted', { issue: 569, taskStatus: 'todo', boundedDecision: true });
  const [grant, request] = await Promise.all([
    one('SELECT grant_id FROM comind.cm_foundry_capability_grant WHERE profile_id = $1', [fixture.profile.id]),
    one('SELECT authorization_request_id FROM comind.cm_foundry_authorization_decision WHERE authorization_decision_id = $1', [fixture.decision.id]),
  ]);
  const binding = {
    taskId: fixture.task.id, projectId: fixture.project.id, profileId: fixture.profile.id,
    authorizationDecisionId: fixture.decision.id, grantId: grant.grant_id, targetRef: fixture.targetRef,
    capabilityCode: fixture.capabilityCode, supabaseProjectRef: randomBytes(10).toString('hex'),
    headSha: process.env.FOUNDRY_HOST_TEST_CANDIDATE_SHA, baseSha: process.env.FOUNDRY_HOST_TEST_BASE_SHA,
  };
  const cutoff = Date.now() + 120_000;
  const stopAt = new Date(Math.floor(cutoff / 1000) * 1000).toISOString().replace('.000Z', 'Z');
  const environment = randomUUID();
  const env = {
    FOUNDRY_HOST_TEST_ONLY: 'true', FOUNDRY_HOST_TEST_ENABLED: 'true', FOUNDRY_HOST_ALLOW_PAID_MODELS: 'false',
    RAILWAY_ENVIRONMENT_NAME: 'test', RAILWAY_ENVIRONMENT_ID: environment,
    FOUNDRY_HOST_EXPECTED_ENVIRONMENT_ID: environment, RAILWAY_GIT_COMMIT_SHA: binding.headSha,
    FOUNDRY_HOST_BINDING: JSON.stringify(binding), FOUNDRY_HOST_TEST_STOP_AT: stopAt,
    FOUNDRY_HOST_TEMPORAL_ADDRESS: 'foundry-ops-001-temporal.railway.internal:7233',
    FOUNDRY_HOST_DB_PASSWORD: randomUUID(), FOUNDRY_HOST_DB_CA: '-----BEGIN CERTIFICATE-----',
  };
  assert.equal(hostedFoundryConfiguration(env).binding.taskId, binding.taskId);
  assert.throws(() => hostedFoundryDeadline(stopAt, cutoff), /cutoff/);
  assert.throws(() => hostedFoundryConfiguration({ ...env, FOUNDRY_HOST_TEST_ENABLED: 'false' }), /dedicated/);
  assert.throws(() => hostedFoundryConfiguration({ ...env, RAILWAY_GIT_COMMIT_SHA: binding.baseSha + 'a' }), /revision/);
  assert.throws(() => hostedFoundryConfiguration({ ...env, FOUNDRY_HOST_TEMPORAL_ADDRESS: '127.0.0.1:7233' }), /private/);
  assert.throws(() => hostedFoundryConfiguration({ ...env, FOUNDRY_HOST_BINDING: JSON.stringify({
    ...binding, supabaseProjectRef: 'sbgfuanxiqepcoboxzcl',
  }) }), /isolated/);

  const clear = {
    kind: 'comind.foundry.test-clear.v1', repository: 'jlhogarth/CoMind', issue: 569, pullRequest: 606,
    branch: 'issue-569-foundry-test-worker', headSha: binding.headSha, baseSha: binding.baseSha,
    taskId: binding.taskId, supabaseProjectRef: binding.supabaseProjectRef, grantId: binding.grantId,
    l4aAuthorized: true, oneIssueOneBranchOnePr: true, noPlaceholder: true,
    collisionClear: true, freshnessClear: true, dependencyValid: true, costGuardrailClear: true,
    productionChange: false, secretsPresent: false,
  };
  const requestId = request.authorization_request_id;
  const freshRequest = await query(
    `UPDATE comind.cm_foundry_authorization_request SET
       evidence_refs = $2::jsonb, expires_at = clock_timestamp() + interval '3 minutes'
       WHERE authorization_request_id = $1 RETURNING authorization_request_id`,
    [requestId, JSON.stringify([clear])],
  );
  assert.equal(freshRequest.rowCount, 1);

  // A previously expired decision stays immutable and must not block a newly reviewed request.
  const expiredRequest = await one(`INSERT INTO comind.cm_foundry_authorization_request(
       requesting_profile_id, requesting_actor_id, capability_id, project_id, task_id,
       authority_level, environment, target_kind, target_ref, reason, status, requested_at, expires_at)
     SELECT requesting_profile_id, requesting_actor_id, capability_id, project_id, task_id,
       authority_level, environment, target_kind, target_ref, 'Prior expired canary', 'expired',
       clock_timestamp() - interval '20 minutes', clock_timestamp() - interval '10 minutes'
     FROM comind.cm_foundry_authorization_request WHERE authorization_request_id = $1
     RETURNING authorization_request_id`, [requestId]);
  await query(`INSERT INTO comind.cm_foundry_authorization_decision(
       authorization_request_id, decision, decided_by_actor_id, decision_basis, decided_at, effective_until)
     SELECT $2, 'approved', decided_by_actor_id, 'Historical expired decision',
       clock_timestamp() - interval '20 minutes', clock_timestamp() - interval '10 minutes'
     FROM comind.cm_foundry_authorization_decision WHERE authorization_request_id = $1`,
    [requestId, expiredRequest.authorization_request_id]);
  const roleScript = await readFile(new URL('../../db/test/foundry-ops-569-runner.sql', import.meta.url), 'utf8');
  const roleSql = roleScript.slice(roleScript.indexOf('DO $bootstrap$'), roleScript.lastIndexOf('COMMIT;'));
  const sql = await admin.connect();
  try {
    for (let i = 0; i < 2; i++) {
      await sql.query('BEGIN');
      try {
        await sql.query("SELECT set_config('comind.foundry_569_install_task', $1, true)", [binding.taskId]);
        await sql.query(roleSql);
        await sql.query('COMMIT');
      } catch (error) {
        await sql.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    sql.release();
  }

  const password = randomUUID(); // Generated only for this disposable PostgreSQL cluster.
  await query(`ALTER ROLE ${FOUNDRY_HOST_DB_ROLE} LOGIN PASSWORD '${password}'`);
  runner = new pg.Pool({ host: address.hostname, port: +address.port || 5432,
    user: FOUNDRY_HOST_DB_ROLE, password, database: 'postgres', max: 2 });
  const scoped = (sql, params) => runner.query(sql, params);
  await verifyHostedFoundryDatabase(scoped);
  await assert.rejects(verifyHostedFoundryDatabase(query), /unscoped/);
  await assert.rejects(scoped("SELECT * FROM comind.cm_foundry_claim_work('no-access', 30)"), { code: '42501' });
  await assert.rejects(scoped(`UPDATE comind.cm_foundry_authorization_request SET status = 'cancelled'`), { code: '42501' });
  await assert.rejects(scoped("SELECT comind.cm_foundry_569_rulebook('DRULE-C11','{}'::jsonb,true)"), /outside the exact lease/);

  const unrelated = await one(`INSERT INTO comind.cm_task (project_id, title, priority, status)
    VALUES ($1, 'Earlier unrelated synthetic task', 1, 'todo') RETURNING task_id`, [binding.projectId]);
  await query('INSERT INTO comind.cm_foundry_work_lease (task_id, max_attempts) VALUES ($1,1)', [unrelated.task_id]);
  assert.equal((await scoped('SELECT task_id FROM comind.cm_task WHERE task_id = $1', [unrelated.task_id])).rows.length, 0);
  assert.equal((await scoped("UPDATE comind.cm_task SET status = 'done' WHERE task_id = $1", [unrelated.task_id])).rowCount, 0);
  const workload = {
    workflowId: hostedFoundryWorkflowId(binding.taskId), runId: randomUUID(),
    workerId: 'foundry-ops-001-' + randomUUID(),
  };
  let revisionChecks = 0;
  const verifyFixtureRevision = async (candidate) => {
    assert.equal(candidate.headSha, binding.headSha);
    revisionChecks++;
  };
  const execute = (b = binding, w = workload, until = cutoff, verify = verifyFixtureRevision) =>
    executeHostedFoundryTestTask(runner, b, w, until, verify);
  const readback = () => one(
    `SELECT l.state, l.attempt_count, l.fencing_epoch::int, t.status,
       (SELECT count(*)::int FROM comind.cm_foundry_execution_context e WHERE e.task_id = l.task_id) AS attempts,
       (SELECT count(*)::int FROM comind.cm_foundry_work_lease_event ev WHERE ev.task_id = l.task_id) AS events
       FROM comind.cm_foundry_work_lease l JOIN comind.cm_task t USING (task_id) WHERE l.task_id = $1`,
    [binding.taskId],
  );
  const pristine = await readback();
  await assert.rejects(execute(binding, workload, Date.now()), /closed/);
  await assert.rejects(execute(binding, { ...workload, workflowId: hostedFoundryWorkflowId(unrelated.task_id) }), /unbound/);
  await assert.rejects(execute(binding, workload, cutoff, async () => { throw new Error('Fixture PR revision changed'); }), /revision changed/);
  await query("UPDATE comind.cm_foundry_authorization_request SET evidence_refs = '[]'::jsonb WHERE authorization_request_id = $1", [requestId]);
  await assert.rejects(execute(), /current CLEAR/);
  await query('UPDATE comind.cm_foundry_authorization_request SET evidence_refs = $2::jsonb WHERE authorization_request_id = $1',
    [requestId, JSON.stringify([clear])]);
  await assert.rejects(execute({ ...binding, grantId: randomUUID() }), /current CLEAR/);
  assert.deepEqual(await readback(), pristine);
  await verifyHostedFoundryAdmission(scoped, binding);
  const results = await Promise.allSettled([execute(), execute()]);
  const executed = results.filter(r => r.status === 'fulfilled' && r.value.disposition === 'executed');
  assert.equal(executed.length, 1, results.filter(r => r.status === 'rejected').map(r => r.reason.message).join('\n'));
  if (results.some(r => r.status === 'rejected')) {
    assert.match(results.find(r => r.status === 'rejected').reason.message, /current CLEAR/);
  }
  const receipt = executed[0].value;
  const after = await readback();
  assert.deepEqual(after, { state: 'completed', attempt_count: 1, fencing_epoch: 1, status: 'done', attempts: 1, events: 2 });
  await query('UPDATE comind.cm_foundry_capability_grant SET revoked_at = clock_timestamp() WHERE grant_id = $1', [binding.grantId]);
  await assert.rejects(verifyHostedFoundryAdmission(scoped, binding), /scoped grant/);
  const replay = await execute(binding, { ...workload, workerId: 'foundry-ops-001-' + randomUUID() });
  assert.deepEqual(replay, { ...receipt, disposition: 'reconciled' });
  await assert.rejects(execute(binding, { ...workload, runId: randomUUID() }), /prior evidence/);
  assert.deepEqual(await readback(), after);
  assert.deepEqual(await one('SELECT state, attempt_count FROM comind.cm_foundry_work_lease WHERE task_id = $1',
    [unrelated.task_id]), { state: 'ready', attempt_count: 0 });
  assert.deepEqual((await query(`SELECT c.control_key, d.decision FROM comind_pm.pm_governance_runtime_decisions d
    JOIN comind_pm.pm_governance_control_families c ON c.id = d.control_id
    ORDER BY c.control_key`)).rows, [{ control_key: 'DRULE-C11', decision: 'allow' }, { control_key: 'DRULE-C17', decision: 'allow' }]);
  console.log(JSON.stringify({ proof: 'scoped-host-task-adapter', task: receipt.taskStatus, lease: receipt.leaseState,
    attempts: after.attempt_count, events: after.events, ruleBookDecisions: 2, revisionChecks, unrelatedTaskUnchanged: true,
    priorExecutionReconciledAfterRevocation: true, roleInstallIdempotent: true, fixture: 'loopback PostgreSQL 17' }));
} finally {
  await runner?.end();
  await admin.end();
}
