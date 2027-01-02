import { writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NativeConnection, Worker } from '@temporalio/worker';
import { heartbeatProbe } from './activities.js';

const DRAIN_MS = 6_000;
const MAX_WINDOW_MS = 24 * 60 * 60 * 1000;

async function main(): Promise<void> {
  const stopAt = process.env.AED_TEST_STOP_AT ?? '';
  const canonicalStop = stopAt.includes('.') ? stopAt : `${stopAt.slice(0, -1)}.000Z`;
  const cutoff = Date.parse(stopAt);
  const windowMs = cutoff - Date.now();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(stopAt)
      || !Number.isFinite(windowMs)
      || new Date(cutoff).toISOString() !== canonicalStop
      || windowMs <= DRAIN_MS || windowMs > MAX_WINDOW_MS) {
    throw new Error('AED_TEST_STOP_AT must be a UTC timestamp with more than six seconds and at most 24 hours remaining');
  }
  const taskQueue = process.env.AED_TEST_TASK_QUEUE ?? '';
  if (process.env.AED_TEST_ONLY !== 'true' || !/^aed-liveness-test-[a-z0-9-]{1,60}$/.test(taskQueue)) {
    throw new Error('AED liveness requires explicit Test mode and a dedicated Test task queue');
  }
  const address = process.env.TEMPORAL_ADDRESS ?? '';
  if (!/^(127\.0\.0\.1|[a-z0-9][a-z0-9-]*\.railway\.internal):7233$/.test(address)) {
    throw new Error('AED liveness requires a local or private Railway Temporal endpoint');
  }

  let worker: Worker | undefined;
  let stoppedBy: string | undefined;
  function stop(reason: string): void {
    if (stoppedBy) return;
    stoppedBy = reason;
    if (worker?.getState() === 'RUNNING') worker.shutdown();
  }
  const onTerm = () => stop('SIGTERM');
  const onInt = () => stop('SIGINT');
  process.once('SIGTERM', onTerm);
  process.once('SIGINT', onInt);
  const drain = setTimeout(() => stop('deadline'), Math.max(0, cutoff - Date.now() - DRAIN_MS));
  const hardStop = setTimeout(() => {
    // Synchronous stderr ensures the watchdog receipt can be read before exit.
    writeSync(2, JSON.stringify({ event: 'aed_test_worker_deadline_exceeded', stopAt }) + '\n');
    process.exit(1);
  }, Math.max(0, cutoff - Date.now()));

  let connection: NativeConnection | undefined;
  try {
    connection = await NativeConnection.connect({ address });
    if (stoppedBy) return;
    worker = await Worker.create({
      connection,
      namespace: 'default',
      taskQueue,
      workflowsPath: fileURLToPath(new URL('./liveness-test-workflow.js', import.meta.url)),
      activities: {
        async heartbeatProbe(input: Parameters<typeof heartbeatProbe>[0]) {
          if (stoppedBy || Date.now() >= cutoff - DRAIN_MS) {
            throw new Error('AED liveness Test window closed');
          }
          return heartbeatProbe(input);
        },
      },
      shutdownGraceTime: '5s',
      maxConcurrentActivityTaskExecutions: 1,
      maxConcurrentWorkflowTaskExecutions: 2,
    });
    const running = worker.run();
    if (stoppedBy) {
      worker.shutdown();
    } else {
      console.log(JSON.stringify({ event: 'aed_test_worker_started', taskQueue, stopAt }));
    }
    await running;
    if (!stoppedBy) throw new Error('AED Test worker stopped unexpectedly');
  } finally {
    try {
      await connection?.close();
    } finally {
      clearTimeout(drain);
      clearTimeout(hardStop);
      process.off('SIGTERM', onTerm);
      process.off('SIGINT', onInt);
    }
    if (stoppedBy) console.log(JSON.stringify({ event: 'aed_test_worker_stopped', stoppedBy, stopAt }));
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : 'AED Test worker failed'}\n`);
  process.exitCode = 1;
});
