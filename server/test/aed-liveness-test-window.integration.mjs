import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { Client, Connection } from '@temporalio/client';
import { adaptiveWakePlan, LIFECYCLE } from '../lib/aed-adaptive-liveness.js';

const address = process.env.TEMPORAL_ADDRESS ?? '127.0.0.1:7233';
const taskQueue = `aed-liveness-test-${randomUUID()}`;
const cutoff = Date.now() + 16_000;
const stopAt = new Date(cutoff).toISOString();

function startWorker(cfg = {}) {
  const child = spawn(process.execPath, ['dist/aed-temporal/liveness-test-main.js'], {
    env: { PATH: process.env.PATH, TEMPORAL_ADDRESS: address, AED_TEST_ONLY: 'true',
      AED_TEST_TASK_QUEUE: taskQueue, AED_TEST_STOP_AT: stopAt, ...cfg },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let diagnostics = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
  child.stderr.setEncoding('utf8').on('data', (chunk) => { diagnostics += chunk; });
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal, output, diagnostics, endedAt: Date.now() }));
  });
  return { child, exited };
}

const connection = await Connection.connect({ address });
const client = new Client({ connection });
const worker = startWorker();
try {
  const semanticLastProgressAt = new Date().toISOString();
  const plan = adaptiveWakePlan({
    state: LIFECYCLE.RUNNING, now: semanticLastProgressAt, stateEnteredAt: semanticLastProgressAt,
    eventExpected: false, history: { fallbackMs: 1_000 },
  });
  const handle = await client.workflow.start('aedLivenessWorkflow', {
    taskQueue,
    workflowId: `aed-liveness-cutoff-${randomUUID()}`,
    workflowExecutionTimeout: '12s',
    args: [{ laneId: 'aed-liveness-cutoff-test', lifecycleState: LIFECYCLE.RUNNING,
      semanticLastProgressAt, plan, heartbeatProbeIterations: 1 }],
  });
  const result = await handle.result();
  assert.equal(result.wakeSource, 'durable_timer');
  assert.equal(result.heartbeat.semanticProgressMutated, false);
  const closed = await worker.exited;
  assert.equal(closed.code, 0, closed.diagnostics);
  assert.equal(closed.signal, null);
  assert.match(closed.output, /"event":"aed_test_worker_stopped","stoppedBy":"deadline"/);
  assert.ok(closed.endedAt < cutoff, 'worker must exit before cutoff');

  const expired = await startWorker({ AED_TEST_STOP_AT: new Date(Date.now() - 1_000).toISOString() }).exited;
  assert.equal(expired.code, 1);
  assert.match(expired.diagnostics, /AED_TEST_STOP_AT must be/);
  assert.doesNotMatch(expired.output, /aed_test_worker_started/);
  const wrongQueue = await startWorker({ AED_TEST_STOP_AT: new Date(Date.now() + 30_000).toISOString(),
    AED_TEST_TASK_QUEUE: 'shared-aed' }).exited;
  assert.equal(wrongQueue.code, 1);
  assert.match(wrongQueue.diagnostics, /dedicated Test task queue/);
  console.log(JSON.stringify({ event: 'aed_liveness_test_cutoff_verified', workflowId: handle.workflowId,
    taskQueue, stopAt, workerExitedAt: new Date(closed.endedAt).toISOString(),
    wakeSource: result.wakeSource, expiredRestartRejected: true, wrongQueueRejected: true,
    semanticProgressMutated: false, modelRequests: 0 }));
} finally {
  if (worker.child.exitCode === null && worker.child.signalCode === null) {
    worker.child.kill('SIGKILL');
    await worker.exited;
  }
  await connection.close();
}
