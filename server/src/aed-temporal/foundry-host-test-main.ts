import { randomUUID } from 'node:crypto';
import { writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ApplicationFailure, Context } from '@temporalio/activity';
import { Client, Connection, WorkflowExecutionAlreadyStartedError } from '@temporalio/client';
import { NativeConnection, Runtime, Worker } from '@temporalio/worker';
import type { QueryFunction } from '../db.js';
import {
  FOUNDRY_HOST_DRAIN_MS, FOUNDRY_HOST_NAMESPACE, createHostedFoundryPool, hostedFoundryConfiguration,
  hostedFoundryTaskQueue, hostedFoundryWorkflowId, readFoundryGceMetadata, waitForHostedFoundryPrerequisite,
} from './foundry-host-config.js';
import {
  executeHostedFoundryTestTask, verifyHostedFoundryAdmission, verifyHostedFoundryDatabase, verifyHostedFoundryRevision,
} from './foundry-host-task.js';

async function main(): Promise<void> {
  const gce = process.env.FOUNDRY_HOST_PROVIDER === 'gce' && process.env.FOUNDRY_HOST_TEST_ONLY === 'true'
    && process.env.FOUNDRY_HOST_TEST_ENABLED === 'true' ? await readFoundryGceMetadata() : undefined;
  const config = hostedFoundryConfiguration(process.env, Date.now(), gce);
  const { binding, address, cutoff, stopAt } = config;
  const workflowId = hostedFoundryWorkflowId(binding.taskId);
  const taskQueue = hostedFoundryTaskQueue(binding.taskId);
  const workerId = 'foundry-ops-001-' + randomUUID();
  const pool = createHostedFoundryPool(config);
  const query: QueryFunction = async <T>(sql: string, values: unknown[] = []) =>
    ({ rows: (await pool.query(sql, values)).rows as T[] });
  pool.on('error', () => stop('database_connection_lost'));
  let worker: Worker | undefined;
  let stopReason: string | undefined;
  let startupStep = 'target_preflight';
  function stop(reason: string) {
    if (stopReason) return;
    stopReason = reason;
    if (worker?.getState() === 'RUNNING') worker.shutdown();
  }

  const onTerm = () => stop('SIGTERM');
  const onInt = () => stop('SIGINT');
  process.once('SIGTERM', onTerm);
  process.once('SIGINT', onInt);
  const drain = setTimeout(() => stop('deadline'), Math.max(0, cutoff - Date.now() - FOUNDRY_HOST_DRAIN_MS));
  const hardStop = setTimeout(() => {
    writeSync(2, JSON.stringify({ event: 'foundry_host_worker_hard_cutoff', stopAt }) + '\n');
    process.exit(1);
  }, Math.max(0, cutoff - Date.now()));
  let native: NativeConnection | undefined;
  let temporal: Connection | undefined;
  try {
    console.log(JSON.stringify({ event: 'foundry_host_waiting_for_scoped_login', workflowId, stopAt }));
    if (!await waitForHostedFoundryPrerequisite(() => verifyHostedFoundryDatabase(query),
      cutoff - FOUNDRY_HOST_DRAIN_MS, () => stopReason !== undefined, undefined, undefined,
      reason => console.log(JSON.stringify({ event: 'foundry_host_database_readiness', workflowId, reason })))) return;
    await verifyHostedFoundryRevision(binding);
    if (stopReason) return;
    startupStep = 'temporal_connection';
    Runtime.install({ shutdownSignals: [] });
    temporal = await Connection.connect({ address, connectTimeout: '5s' });
    native = await NativeConnection.connect({ address });
    const client = new Client({ connection: temporal, namespace: FOUNDRY_HOST_NAMESPACE });
    startupStep = 'worker_registration';
    worker = await Worker.create({
      connection: native, namespace: FOUNDRY_HOST_NAMESPACE, taskQueue,
      workflowsPath: fileURLToPath(new URL('./foundry-test-terminal-workflow.js', import.meta.url)),
      activities: {
        async finishFoundryTestTask() {
          const activity = Context.current();
          const execution = activity.info.workflowExecution;
          if (stopReason || !execution || execution.workflowId !== workflowId) {
            throw ApplicationFailure.nonRetryable('Foundry Test workflow is outside the open binding');
          }
          activity.heartbeat();
          try {
            const result = await executeHostedFoundryTestTask(pool, binding, {
              ...execution, workerId,
            }, cutoff);
            console.log(JSON.stringify({ event: 'foundry_host_terminal', workflowId,
              runId: execution.runId, taskId: binding.taskId,
              executionContextId: result.executionContextId, disposition: result.disposition }));
            return result;
          } catch {
            // Do not serialize DB driver errors or secret-bearing runtime configuration in history.
            throw ApplicationFailure.nonRetryable('Foundry Test dispatch denied or rolled back');
          }
        },
      },
      maxConcurrentActivityTaskExecutions: 1, maxConcurrentWorkflowTaskExecutions: 2,
      shutdownGraceTime: '4s',
    });
    if (stopReason) return;
    startupStep = 'exact_workflow_arm';
    let previous;
    try {
      previous = await client.workflow.getHandle(workflowId).describe();
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'WorkflowNotFoundError') throw error;
    }
    if (previous && (previous.type !== 'foundryTestTerminalWorkflow' || previous.taskQueue !== taskQueue)) {
      throw new Error('Foundry Test history does not match the exact binding');
    }
    if (!previous) {
      // Build time must not consume the approval freshness window. Wait for the
      // independent operator to attach fresh CLEAR before arming new work.
      console.log(JSON.stringify({ event: 'foundry_host_waiting_for_clear', workflowId, stopAt }));
      const admissionCutoff = cutoff - FOUNDRY_HOST_DRAIN_MS - 65_000;
      if (!await waitForHostedFoundryPrerequisite(() => verifyHostedFoundryAdmission(query, binding),
        admissionCutoff, () => stopReason !== undefined)) return;
      await verifyHostedFoundryRevision(binding);
      if (stopReason || Date.now() >= admissionCutoff) return;
      try {
        await client.workflow.start('foundryTestTerminalWorkflow', {
          workflowId, taskQueue, workflowIdReusePolicy: 'REJECT_DUPLICATE', workflowExecutionTimeout: '65s',
        });
      } catch (error) {
        if (!(error instanceof WorkflowExecutionAlreadyStartedError)) throw error;
        const current = await client.workflow.getHandle(workflowId).describe();
        if (current.type !== 'foundryTestTerminalWorkflow' || current.taskQueue !== taskQueue) throw error;
      }
    }
    if (stopReason) return;
    startupStep = 'running';
    console.log(JSON.stringify({ event: 'foundry_host_worker_ready', workflowId, taskQueue, stopAt }));
    await worker.run();
    if (!stopReason) throw new Error('Foundry Test worker stopped unexpectedly');
  } catch {
    throw new Error('Foundry Test worker stopped at ' + startupStep);
  } finally {
    try {
      await Promise.allSettled([pool.end(), native?.close(), temporal?.close()]);
    } finally {
      clearTimeout(drain);
      clearTimeout(hardStop);
      process.off('SIGTERM', onTerm);
      process.off('SIGINT', onInt);
    }
    if (stopReason) console.log(JSON.stringify({ event: 'foundry_host_worker_stopped', stopReason, stopAt }));
  }
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : 'Foundry Test worker failed') + '\n');
  process.exitCode = 1;
});
