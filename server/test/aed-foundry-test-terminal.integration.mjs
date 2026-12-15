import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { Client, Connection } from '@temporalio/client';
import { readFoundryLifecycle } from '../dist/foundry-lifecycle.js';
import {
  createFoundryTerminalTestPool,
  executeFoundryTerminalTestTask,
  verifyFoundryTerminalTestDatabase,
} from '../dist/aed-temporal/foundry-test-terminal.js';
import { createFoundryLifecycleFixture } from './support/foundry-lifecycle-fixture.mjs';

const address = process.env.TEMPORAL_ADDRESS;
assert.match(address ?? '', /^127\.0\.0\.1:[0-9]{1,5}$/);
const databaseUrl = process.env.DATABASE_URL ?? '';
const pool = createFoundryTerminalTestPool(process.env.FOUNDRY_TEST_ONLY === 'true', databaseUrl);
const query = (sql, values) => pool.query(sql, values);
const taskQueue = 'foundry-terminal-test-' + randomUUID();
const workflowId = 'foundry-ops-001-' + randomUUID();
const workers = [];
const safety = {
  l4aAuthorized: true, oneIssueOneBranchOnePr: true, noPlaceholder: true,
  collisionClear: true, freshnessClear: true, dependencyValid: true,
  costGuardrailClear: true, productionChange: false, productionAuthorized: false, secretsPresent: false,
};

async function waitFor(read, label, timeoutMs = 15_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const found = read();
    if (found) return found;
    await setTimeout(25);
  }
  throw new Error('Timed out waiting for ' + label);
}

function startWorker(binding, holdAfterCommit) {
  const instance = {
    events: [], stderr: '', exit: null, failure: null,
    child: fork(fileURLToPath(new URL('./support/foundry-test-terminal-worker.mjs', import.meta.url)), [], {
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: {
        PATH: process.env.PATH, DATABASE_URL: databaseUrl, FOUNDRY_TEST_ONLY: 'true',
        FOUNDRY_TERMINAL_TEST_BINDING: JSON.stringify({
          address, taskQueue, workflowId, workerId: 'issue569-' + randomUUID(), binding, safety, holdAfterCommit,
        }),
      },
    }),
  };
  instance.child.on('message', (message) => instance.events.push(message));
  instance.child.once('exit', (code, signal) => { instance.exit = { code, signal }; });
  instance.child.once('error', (error) => { instance.failure = error; });
  instance.child.stderr.on('data', (chunk) => { instance.stderr = (instance.stderr + chunk).slice(-4000); });
  workers.push(instance);
  return instance;
}

function event(instance, name) {
  return waitFor(() => {
    const found = instance.events.find((value) => value.event === name);
    if (found) return found;
    if (instance.exit || instance.failure) throw new Error('Test worker exited before ' + name + '\n' + instance.stderr);
  }, name);
}

async function readTask(taskId) {
  const { rows } = await query(
    `SELECT t.status AS task_status, l.state AS lease_state, l.attempt_count, l.max_attempts,
              l.fencing_epoch::int,
              (SELECT count(*)::int FROM comind.cm_foundry_execution_context ec WHERE ec.task_id=t.task_id) AS executions,
              (SELECT count(*)::int FROM comind.cm_foundry_adapter_operation ao
               JOIN comind.cm_foundry_execution_context ec USING (execution_context_id)
               WHERE ec.task_id=t.task_id) AS operations,
              (SELECT count(*)::int FROM comind.cm_foundry_execution_outcome eo
               JOIN comind.cm_foundry_execution_context ec USING (execution_context_id)
               WHERE ec.task_id=t.task_id) AS outcomes,
              (SELECT count(*)::int FROM comind.cm_foundry_adapter_operation_result ar
               JOIN comind.cm_foundry_adapter_operation ao USING (adapter_operation_id)
               JOIN comind.cm_foundry_execution_context ec USING (execution_context_id)
               WHERE ec.task_id=t.task_id) AS adapter_results,
              ARRAY(SELECT event_type FROM comind.cm_foundry_work_lease_event e WHERE e.task_id=t.task_id
                    ORDER BY occurred_at) AS lease_events
       FROM comind.cm_task t JOIN comind.cm_foundry_work_lease l USING (task_id) WHERE t.task_id=$1::uuid`,
    [taskId],
  );
  assert.equal(rows.length, 1);
  return rows[0];
}

async function readRulebookDecisions() {
  const { rows } = await query(
    `SELECT c.control_key, d.decision, d.reason_code
       FROM comind_pm.pm_governance_runtime_decisions d
       JOIN comind_pm.pm_governance_control_families c ON c.id = d.control_id
       WHERE c.control_key IN ('DRULE-C11', 'DRULE-C17')
       ORDER BY c.control_key`,
  );
  return rows;
}

let connection;
try {
  await verifyFoundryTerminalTestDatabase(query);
  assert.deepEqual(await readRulebookDecisions(), []);
  const fixture = await createFoundryLifecycleFixture(query, 'timer', { issue: 569, taskStatus: 'todo' });
  const binding = {
    taskId: fixture.task.id, projectId: fixture.project.id, profileId: fixture.profile.id,
    capabilityCode: fixture.capabilityCode, authorizationDecisionId: fixture.decision.id, targetRef: fixture.targetRef,
  };
  const before = await readTask(binding.taskId);
  assert.deepEqual(before, {
    task_status: 'todo', lease_state: 'ready', attempt_count: 0, max_attempts: 1, fencing_epoch: 0,
    executions: 0, operations: 0, outcomes: 0, adapter_results: 0, lease_events: [],
  });
  const negativeRun = { workflowId, runId: randomUUID(), workerId: 'issue569-negative' };
  await assert.rejects(executeFoundryTerminalTestTask(pool, binding, negativeRun, {
    ...safety, freshnessClear: false,
  }), /denied by CLEAR/);
  await assert.rejects(executeFoundryTerminalTestTask(pool, {
    ...binding, authorizationDecisionId: randomUUID(),
  }, negativeRun, safety), { code: 'foundry_rulebook_scope_unavailable' });
  assert.deepEqual(await readTask(binding.taskId), before);
  assert.deepEqual(await readRulebookDecisions(), []);
  const unrelated = await query(
    "INSERT INTO comind.cm_task (project_id, title, status) VALUES ($1::uuid, 'Unrelated Test task', 'todo') RETURNING task_id",
    [fixture.project.id],
  );
  const unrelatedId = unrelated.rows[0].task_id;
  await query("INSERT INTO comind.cm_foundry_work_lease (task_id, max_attempts) VALUES ($1::uuid, 1)", [unrelatedId]);
  await assert.rejects(executeFoundryTerminalTestTask(pool, binding, negativeRun, safety), /requires one admissible synthetic lease/);
  assert.deepEqual(await readTask(unrelatedId), before);
  assert.deepEqual(await readTask(binding.taskId), before);
  await query("DELETE FROM comind.cm_foundry_work_lease WHERE task_id = $1::uuid AND attempt_count = 0", [unrelatedId]);

  connection = await Connection.connect({ address, connectTimeout: '5s' });
  const temporal = new Client({ connection, namespace: 'default' });
  const first = startWorker(binding, true);
  await event(first, 'worker_polling');
  const handle = await temporal.workflow.start('foundryTestTerminalWorkflow', {
    taskQueue, workflowId, workflowExecutionTimeout: '65s', workflowIdReusePolicy: 'REJECT_DUPLICATE',
  });
  const committed = await event(first, 'committed_without_ack');
  assert.equal(committed.runId, handle.firstExecutionRunId);
  assert.equal(committed.receipt.disposition, 'executed');
  assert.equal((await handle.describe()).status.name, 'RUNNING');
  const durableBeforeRestart = await readTask(binding.taskId);
  assert.deepEqual(durableBeforeRestart, {
    task_status: 'done', lease_state: 'completed', attempt_count: 1, max_attempts: 1, fencing_epoch: 1,
    executions: 1, operations: 1, outcomes: 1, adapter_results: 1, lease_events: ['claimed', 'completed'],
  });
  const committedDecisions = await readRulebookDecisions();
  assert.deepEqual(committedDecisions, [
    { control_key: 'DRULE-C11', decision: 'allow', reason_code: 'TRUST_BOUNDARY_ACCEPTABLE' },
    { control_key: 'DRULE-C17', decision: 'allow', reason_code: 'SAME_SCOPE' },
  ]);
  assert.equal(first.child.kill('SIGKILL'), true);
  assert.deepEqual(await waitFor(() => first.exit, 'first worker exit'), { code: null, signal: 'SIGKILL' });
  const replacement = startWorker(binding, false);
  await event(replacement, 'worker_polling');
  const receipt = await handle.result();
  const returned = await event(replacement, 'activity_returned');
  assert.equal(returned.attempt, 2);
  assert.deepEqual(receipt, { ...committed.receipt, disposition: 'reconciled' });
  assert.deepEqual(returned.receipt, receipt);

  const history = (await handle.fetchHistory()).events ?? [];
  const timerIndex = history.findIndex((entry) => entry.timerFiredEventAttributes);
  const activityIndex = history.findIndex((entry) => entry.activityTaskScheduledEventAttributes);
  assert.ok(timerIndex >= 0 && activityIndex > timerIndex, 'The timer must fire before task dispatch');
  assert.equal(history.filter((entry) => entry.activityTaskCompletedEventAttributes).length, 1);
  assert.equal(history.filter((entry) => entry.workflowExecutionCompletedEventAttributes).length, 1);

  // New DB session bypasses both workers and any connection they used.
  const reader = createFoundryTerminalTestPool(true, databaseUrl);
  try {
    const readback = await readFoundryLifecycle((sql, values) => reader.query(sql, values), receipt.executionContextId);
    assert.equal(readback.lifecycleConsistency, 'consistent');
    assert.equal(readback.taskStatus, 'done');
    assert.equal(readback.executionTerminalStatus, 'succeeded');
    assert.equal(readback.adapterOperationId, receipt.adapterOperationId);
  } finally {
    await reader.end();
  }
  const final = await readTask(binding.taskId);
  assert.deepEqual(final, durableBeforeRestart);
  await assert.rejects(
    executeFoundryTerminalTestTask(pool, binding, negativeRun, safety),
    /rejected incomplete or mismatched prior evidence/,
  );
  assert.deepEqual(await readTask(binding.taskId), final);
  assert.deepEqual(await readRulebookDecisions(), committedDecisions);
  replacement.child.kill('SIGTERM');
  assert.deepEqual(await waitFor(() => replacement.exit, 'replacement worker shutdown'), { code: 0, signal: null });
  console.log(JSON.stringify({
    evidence: 'foundry-ops-001-terminal-restart-v1', environment: 'isolated-comind_ci',
    workflowId, runId: handle.firstExecutionRunId, ...receipt, ...final,
    timerFiredBeforeDispatch: true, crashBeforeActivityAck: true, temporalActivityAttempts: returned.attempt,
    clearedNegativeCases: ['CLEAR denied', 'missing authorization rolled back', 'unrelated lease refused', 'wrong run refused'],
    independentReadback: true,
    rulebookDecisions: committedDecisions, workersStopped: true, modelRequests: 0,
  }));
} finally {
  for (const worker of workers) {
    if (!worker.exit && !worker.failure) {
      worker.child.kill('SIGKILL');
      await waitFor(() => worker.exit, 'proof worker cleanup', 5_000);
    }
  }
  await connection?.close();
  await pool.end();
}
