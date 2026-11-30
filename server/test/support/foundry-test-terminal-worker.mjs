import { fileURLToPath } from 'node:url';
import { ApplicationFailure, Context } from '@temporalio/activity';
import { NativeConnection, Worker } from '@temporalio/worker';
import {
  createFoundryTerminalTestPool,
  executeFoundryTerminalTestTask,
} from '../../dist/aed-temporal/foundry-test-terminal.js';

if (!process.send) throw new Error('The Foundry proof worker requires the isolated test harness');
const { address, taskQueue, workflowId, workerId, binding, safety, holdAfterCommit } =
  JSON.parse(process.env.FOUNDRY_TERMINAL_TEST_BINDING ?? '{}');
if (!/^127\.0\.0\.1:[0-9]{1,5}$/.test(address) || !/^foundry-terminal-test-[a-f0-9-]{36}$/.test(taskQueue)) {
  throw new Error('The Foundry proof worker requires loopback Temporal and a dedicated Test queue');
}
const pool = createFoundryTerminalTestPool(process.env.FOUNDRY_TEST_ONLY === 'true', process.env.DATABASE_URL ?? '');
const connection = await NativeConnection.connect({ address });
try {
  const worker = await Worker.create({
    connection, taskQueue, namespace: 'default',
    workflowsPath: fileURLToPath(new URL('../../dist/aed-temporal/foundry-test-terminal-workflow.js', import.meta.url)),
    activities: {
      async finishFoundryTestTask() {
        const activity = Context.current();
        const execution = activity.info.workflowExecution;
        if (execution.workflowId !== workflowId) {
          throw ApplicationFailure.nonRetryable('Workflow is outside the one-task Test binding');
        }
        activity.heartbeat();
        const receipt = await executeFoundryTerminalTestTask(pool, binding, { ...execution, workerId }, safety);
        if (holdAfterCommit && activity.info.attempt === 1) {
          activity.heartbeat();
          // The parent verifies the committed rows, then SIGKILLs this process
          // while Temporal still has no completed invocation.
          process.send({ event: 'committed_without_ack', receipt, runId: execution.runId });
          await activity.cancelled;
        }
        process.send({ event: 'activity_returned', receipt, attempt: activity.info.attempt });
        return receipt;
      },
    },
    maxConcurrentActivityTaskExecutions: 1,
    maxConcurrentWorkflowTaskExecutions: 2,
    shutdownGraceTime: '2s',
    shutdownSignals: [],
  });
  const running = worker.run();
  const stop = () => worker.shutdown();
  process.once('SIGTERM', stop);
  try {
    process.send({ event: 'worker_polling' });
    await running;
  } finally {
    process.off('SIGTERM', stop);
  }
} finally {
  await connection.close();
  await pool.end();
  if (process.connected) process.disconnect();
}
