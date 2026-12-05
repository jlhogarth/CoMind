import { Pool } from 'pg';
import type { QueryFunction } from '../db.js';
import {
  FoundryAdapterRegistry,
  sha256Fingerprint,
} from '../foundry-runtime.js';
import { finalizeBoundedFoundryWork, readFoundryLifecycle } from '../foundry-lifecycle.js';
import { GovernedFoundryRuntimeOrchestrator } from '../rulebook-governed-runtimes.js';
import type { RulebookOperationalAuthority } from '../rulebook-operational-authority.js';
import { assessRecovery } from './activities.js';
import type { AedClearInput } from './recovery-contracts.js';

const FIXTURE_ADAPTER = 'lifecycle_test';
const PROOF_SCOPE = /^synthetic:issue569:([a-z]+):([a-f0-9]{32})$/;

export interface FoundryTerminalTestBinding {
  taskId: string;
  projectId: string;
  profileId: string;
  capabilityCode: string;
  authorizationDecisionId: string;
  targetRef: string;
}

export interface FoundryTerminalTestReceipt {
  taskId: string;
  executionContextId: string;
  executionOutcomeId: string;
  adapterOperationId: string;
  taskStatus: 'done';
  leaseState: 'completed';
  terminalStatus: 'succeeded';
  disposition: 'executed' | 'reconciled';
}

export function createFoundryTerminalTestPool(enabled: boolean, raw: string): Pool {
  if (!enabled) throw new Error('Foundry terminal proof requires explicit Test mode');
  const url = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1'
    || !url.port || !url.username || url.pathname !== '/comind_ci' || url.search || url.hash) {
    throw new Error('Foundry terminal proof requires a dedicated loopback PostgreSQL comind_ci');
  }
  return new Pool({ connectionString: raw, connectionTimeoutMillis: 3_000, max: 1 });
}

export async function verifyFoundryTerminalTestDatabase(query: QueryFunction): Promise<void> {
  // CI publishes its disposable PostgreSQL container on loopback; PostgreSQL
  // sees the bridge address rather than the client's 127.0.0.1 endpoint.
  const { rows } = await query<{ isolated: boolean }>(
    "SELECT current_database() = 'comind_ci' AND current_setting('server_version_num')::int / 10000 = 17 AS isolated",
  );
  if (rows[0]?.isolated !== true) throw new Error('Foundry terminal proof rejected database identity');
}

type TerminalTestWorkflow = { workflowId: string; runId: string; workerId: string };
type TerminalTestClaim = { task_id: string; lease_token: string; fencing_epoch: string };
type PriorExecution = {
  execution_context_id: string;
  execution_outcome_id: string | null;
  matches_binding: boolean;
  result_ref: string | null;
};

export async function executeFoundryTerminalTestTask(
  pool: Pool,
  binding: FoundryTerminalTestBinding,
  workflow: TerminalTestWorkflow,
  safety: AedClearInput,
): Promise<FoundryTerminalTestReceipt> {
  return runDeterministicFoundryTestTask(pool, binding, workflow, {
    async open(query) {
      await verifyFoundryTerminalTestDatabase(query);
      // This lock and the generic claim remain limited to the loopback proof.
      await query('LOCK TABLE comind.cm_foundry_work_lease IN SHARE ROW EXCLUSIVE MODE');
    },
    async claim(query) {
      const now = Date.now();
      const assessment = await assessRecovery({
        controller: workflow.workerId, now: new Date(now).toISOString(), safety,
        lane: {
          workKey: workflow.workflowId, status: 'in_progress', actionable: true, dependenciesValid: true,
          expectedProgressBy: new Date(now - 1_000).toISOString(), nextAction: 'Complete the synthetic Foundry task',
          events: [{ type: 'implementation_commit', at: new Date(now - 5_000).toISOString(), verified: true }],
        },
      });
      if (assessment.action !== 'RECOVER' || safety.productionChange !== false || safety.secretsPresent !== false) {
        throw new Error('Foundry terminal proof denied by CLEAR');
      }
      const admitted = await query<{ admitted: boolean }>(
        `SELECT l.state = 'ready' AND l.attempt_count = 0 AND l.max_attempts = 1
              AND l.fencing_epoch = 0 AND l.not_before <= clock_timestamp()
              AND t.status = 'todo' AND t.project_id = $2::uuid
              AND c.adapter = $4::text AND NOT c.cost_bearing
              AND NOT EXISTS (SELECT 1 FROM comind.cm_foundry_work_lease other
                              WHERE other.task_id <> l.task_id AND other.state IN ('ready', 'leased')) AS admitted
         FROM comind.cm_foundry_work_lease l
         JOIN comind.cm_task t USING (task_id)
         JOIN comind.cm_foundry_capability c ON c.capability_code = $3::text
         WHERE l.task_id = $1::uuid FOR UPDATE OF t`,
        [binding.taskId, binding.projectId, binding.capabilityCode, FIXTURE_ADAPTER],
      );
      if (admitted.rows[0]?.admitted !== true) throw new Error('Foundry terminal proof requires one admissible synthetic lease');
      return (await query<TerminalTestClaim>(
        'SELECT task_id::text, lease_token::text, fencing_epoch::text FROM comind.cm_foundry_claim_work($1::text, 30)',
        [workflow.workerId],
      )).rows;
    },
  });
}

// Shared transaction and receipt integrity; the caller must bind and verify its
// own Test database and admission policy before this adapter can run.
export async function runDeterministicFoundryTestTask(
  pool: Pool,
  binding: FoundryTerminalTestBinding,
  workflow: TerminalTestWorkflow,
  policy: {
    open(query: QueryFunction): Promise<void>;
    claim(query: QueryFunction): Promise<TerminalTestClaim[]>;
    beforeFinalize?(query: QueryFunction): Promise<void>;
    authority?(query: QueryFunction): RulebookOperationalAuthority;
  },
): Promise<FoundryTerminalTestReceipt> {
  const scope = PROOF_SCOPE.exec(binding.targetRef);
  if (!scope || binding.capabilityCode !== 'foundry.test.issue569.' + scope[1] + '.' + scope[2]
    || !workflow.workflowId.startsWith('foundry-ops-001-') || !workflow.runId) {
    throw new Error('Foundry terminal proof rejected an unbound synthetic request');
  }
  const idempotencyKey = 'issue569-terminal:' + binding.taskId;
  const resultRef = 'synthetic://issue569/' + sha256Fingerprint({
    taskId: binding.taskId,
    workflowId: workflow.workflowId,
    runId: workflow.runId,
  });
  const client = await pool.connect();
  const query: QueryFunction = async <T>(sql: string, values: unknown[] = []) =>
    ({ rows: (await client.query(sql, values)).rows as T[] });
  let discardConnection: Error | undefined;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '4s'; SET LOCAL idle_in_transaction_session_timeout = '6s'");
    await policy.open(query);
    const prior = await query<PriorExecution>(
      `SELECT ec.execution_context_id::text, eo.execution_outcome_id::text, ar.result_ref,
              (ec.task_id = $1::uuid AND ec.idempotency_key = $2::text AND ec.project_id = $3::uuid
               AND ec.profile_id = $4::uuid AND ec.authorization_decision_id = $5::uuid
               AND ec.environment = 'isolated' AND ec.context->>'capability_code' = $6::text
               AND ec.context->>'target_ref' = $7::text) AS matches_binding
       FROM comind.cm_foundry_execution_context ec
       LEFT JOIN comind.cm_foundry_execution_outcome eo USING (execution_context_id)
       LEFT JOIN comind.cm_foundry_adapter_operation_result ar USING (adapter_operation_result_id)
       WHERE ec.task_id = $1::uuid OR ec.idempotency_key = $2::text`,
      [binding.taskId, idempotencyKey, binding.projectId, binding.profileId,
        binding.authorizationDecisionId, binding.capabilityCode, binding.targetRef],
    );
    if (prior.rows.length > 0) {
      const row = prior.rows[0];
      if (prior.rows.length !== 1 || row.matches_binding !== true || !row.execution_outcome_id
        || row.result_ref !== resultRef) {
        throw new Error('Foundry terminal proof rejected incomplete or mismatched prior evidence');
      }
      const lifecycle = await readFoundryLifecycle(query, row.execution_context_id);
      if (lifecycle.lifecycleConsistency !== 'consistent' || lifecycle.taskStatus !== 'done'
        || lifecycle.leaseState !== 'completed' || lifecycle.executionTerminalStatus !== 'succeeded'
        || lifecycle.attemptCount !== 1 || lifecycle.maxAttempts !== 1 || lifecycle.fencingEpoch !== 1
        || !lifecycle.adapterOperationId) {
        throw new Error('Foundry terminal proof rejected inconsistent prior terminal evidence');
      }
      await client.query('COMMIT');
      return {
        taskId: binding.taskId, executionContextId: row.execution_context_id,
        executionOutcomeId: row.execution_outcome_id, adapterOperationId: lifecycle.adapterOperationId,
        taskStatus: 'done', leaseState: 'completed', terminalStatus: 'succeeded', disposition: 'reconciled',
      };
    }

    const claimed = await policy.claim(query);
    const lease = claimed[0];
    if (claimed.length !== 1 || !lease || lease.task_id !== binding.taskId || lease.fencing_epoch !== '1') {
      throw new Error('Foundry terminal proof rejected an unexpected canonical claim');
    }
    const adapters = new FoundryAdapterRegistry();
    adapters.register(FIXTURE_ADAPTER, async () => ({
      status: 'succeeded', resultRef, summary: 'Completed the deterministic Foundry Test task',
    }));
    const result = await new GovernedFoundryRuntimeOrchestrator(
      query, adapters, () => new Date(), policy.authority?.(query),
    ).execute({
      ...binding, idempotencyKey, authorityLevel: 'C1', environment: 'isolated', targetKind: 'repository',
      input: { synthetic: true, workflowId: workflow.workflowId, workflowRunId: workflow.runId },
    });
    if (result.terminalStatus !== 'succeeded') throw new Error('Deterministic Foundry Test task did not succeed');
    await policy.beforeFinalize?.(query);
    const finalized = await finalizeBoundedFoundryWork(query, {
      taskId: binding.taskId, workerInstanceId: workflow.workerId, leaseToken: lease.lease_token,
      fencingEpoch: lease.fencing_epoch, executionContextId: result.executionContextId,
      adapterOperationId: result.adapterOperationId, terminalStatus: result.terminalStatus,
    });
    if (finalized.taskStatus !== 'done' || finalized.leaseState !== 'completed') {
      throw new Error('Foundry terminal proof did not finalize the successful task');
    }
    await client.query('COMMIT');
    return {
      taskId: binding.taskId, executionContextId: result.executionContextId,
      executionOutcomeId: result.executionOutcomeId, adapterOperationId: result.adapterOperationId,
      taskStatus: finalized.taskStatus, leaseState: finalized.leaseState,
      terminalStatus: result.terminalStatus, disposition: 'executed',
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => { discardConnection = new Error('Test transaction rollback failed'); });
    throw error;
  } finally {
    client.release(discardConnection);
  }
}
