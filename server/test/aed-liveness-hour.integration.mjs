import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Client, Connection } from '@temporalio/client';
import { adaptiveWakePlan, LIFECYCLE } from '../lib/aed-adaptive-liveness.js';

const runSeconds = Number(process.env.AED_SOAK_SECONDS ?? '3600');
assert.ok(Number.isInteger(runSeconds) && runSeconds >= 36 && runSeconds <= 3600);
const address = '127.0.0.1:7233';
const runId = randomUUID();
const taskQueue = `aed-liveness-test-${runId}`;
const connection = await Connection.connect({ address });
const client = new Client({ connection });
const startAt = Date.now();
const stopAt = new Date(startAt + runSeconds * 1000).toISOString();
const children = [];
const semanticLastProgressAt = new Date(startAt).toISOString();
const emit = (event, fields = {}) => console.log(JSON.stringify({ event, runId, ...fields }));

function startWorker() {
  const child = spawn(process.execPath, ['dist/aed-temporal/liveness-test-main.js'], {
    env: { PATH: process.env.PATH, TEMPORAL_ADDRESS: address,
      AED_TEST_ONLY: 'true', AED_TEST_TASK_QUEUE: taskQueue, AED_TEST_STOP_AT: stopAt },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const closed = once(child, 'close');
  children.push({ child, closed });
  child.stdout.pipe(process.stdout, { end: false });
  return { child, closed };
}

function submit(name, eventExpected, fallbackMs) {
  const plan = adaptiveWakePlan({ state: LIFECYCLE.RUNNING, now: semanticLastProgressAt,
    stateEnteredAt: semanticLastProgressAt, eventExpected, history: { fallbackMs } });
  return client.workflow.start('aedLivenessWorkflow', { taskQueue,
    workflowId: `${name}-${runId}`, workflowExecutionTimeout: '30s',
    args: [{ laneId: 'aed-hour-test', lifecycleState: LIFECYCLE.RUNNING, plan,
      semanticLastProgressAt, heartbeatProbeIterations: 1 }] });
}

async function waitForWaiting(handle) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      if ((await handle.query('aedStatus')).waiting) return;
    } catch {
      // The initial workflow task may still be waiting for a poller.
    }
    await delay(100);
  }
  throw new Error('AED workflow never reported waiting');
}

function assertHeartbeat(result, wakeSource) {
  assert.equal(result.wakeSource, wakeSource);
  assert.equal(result.heartbeat.heartbeatCount, 1);
  assert.equal(result.heartbeat.semanticProgressMutated, false);
  assert.equal(result.semanticLastProgressAt, semanticLastProgressAt);
}

function sample(worker, checkpoint) {
  const output = execFileSync('ps', ['-p', String(worker.child.pid), '-o', 'rss=,pcpu='], { encoding: 'utf8' });
  const [rssKiB, cpuPercent] = output.trim().split(/\s+/).map(Number);
  assert.ok(rssKiB > 0 && Number.isFinite(cpuPercent));
  emit('aed_soak_sample', { checkpoint, at: new Date().toISOString(), rssKiB, cpuPercent, modelRequests: 0 });
}

let worker = startWorker();
try {
  emit('aed_soak_started', { taskQueue, startAt: new Date(startAt).toISOString(), stopAt, runSeconds });
  const first = await submit('aed-soak-initial-timer', false, 1_000);
  assertHeartbeat(await first.result(), 'durable_timer');
  sample(worker, 'initial_timer');

  // Leave a workflow waiting, stop the worker, and signal it while no worker is polling.
  const replay = await submit('aed-soak-replay', true, 120_000);
  await waitForWaiting(replay);
  const firstExecutionRunId = replay.firstExecutionRunId;
  worker.child.kill('SIGTERM');
  assert.deepEqual(await worker.closed, [0, null]);
  const eventId = randomUUID();
  await replay.signal('externalWake', { eventId, observedAt: new Date().toISOString(), cause: 'test_worker_replacement' });
  worker = startWorker();
  const resumed = await replay.result();
  assertHeartbeat(resumed, 'event');
  assert.equal(resumed.externalWake.eventId, eventId);
  assert.equal((await replay.describe()).runId, firstExecutionRunId);
  emit('aed_soak_replay_verified', { workflowId: replay.workflowId, firstExecutionRunId, eventId });

  // Sample at quarter intervals, then require a final timer wake before the drain period.
  const cadence = runSeconds >= 120 ? 4 : 2;
  for (let index = 1; index < cadence; index += 1) {
    await delay(Math.max(0, startAt + runSeconds * 1000 * index / cadence - Date.now()));
    const timer = await submit(`aed-soak-timer-${index}`, false, 1_000);
    assertHeartbeat(await timer.result(), 'durable_timer');
    sample(worker, `quarter_${index}`);
  }
  await delay(Math.max(0, Date.parse(stopAt) - 12_000 - Date.now()));
  const final = await submit('aed-soak-final-timer', false, 1_000);
  assertHeartbeat(await final.result(), 'durable_timer');
  sample(worker, 'final_timer');
  assert.deepEqual(await worker.closed, [0, null]);
  assert.ok(Date.now() < Date.parse(stopAt), 'worker did not exit before cutoff');

  const stoppedAt = new Date().toISOString();
  await delay(Math.max(0, Date.parse(stopAt) - Date.now()));
  const expired = startWorker();
  assert.deepEqual(await expired.closed, [1, null]);
  emit('aed_soak_completed', { stopAt, stoppedAt,
    workerStopped: true, expiredWindowRestartRejected: true, syntheticWorkflowCount: cadence + 2,
    modelRequests: 0, railwayDeployments: 0 });
} finally {
  for (const { child, closed } of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
  }
  await connection.close();
}
