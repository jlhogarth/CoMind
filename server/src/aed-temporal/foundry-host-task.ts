import type { Pool } from 'pg';
import type { QueryFunction } from '../db.js';
import type { RulebookExecutionDecision } from '../providers/rulebook-execution-preflight.js';
import { runRequiredRulebookOperationalPreflight } from '../rulebook-operational-authority.js';
import {
  FOUNDRY_HOST_DB_ROLE, FOUNDRY_HOST_DRAIN_MS, hostedFoundryWorkflowId, readHostedFoundryBinding,
  type HostedFoundryBinding,
} from './foundry-host-config.js';
import { runDeterministicFoundryTestTask } from './foundry-test-terminal.js';

const REPO = 'jlhogarth/CoMind';
const ISSUE = 569;
const PR = 606;
const BRANCH = 'issue-569-foundry-test-worker';

// The trusted operator attaches this narrowly scoped evidence to the existing
// authorization request after review. The worker never creates source facts,
// grants or approvals, and no Temporal input can supply any of them.
function requiredClearEvidence(b: HostedFoundryBinding) {
  return {
    kind: 'comind.foundry.test-clear.v1', repository: REPO, issue: ISSUE, pullRequest: PR,
    branch: BRANCH, headSha: b.headSha, baseSha: b.baseSha, taskId: b.taskId,
    supabaseProjectRef: b.supabaseProjectRef, grantId: b.grantId,
    l4aAuthorized: true, oneIssueOneBranchOnePr: true, noPlaceholder: true,
    collisionClear: true, freshnessClear: true, dependencyValid: true,
    costGuardrailClear: true, productionChange: false, secretsPresent: false,
  };
}

export async function verifyHostedFoundryRevision(binding: HostedFoundryBinding): Promise<void> {
  const response = await fetch('https://api.github.com/repos/' + REPO + '/pulls/' + PR, {
    headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(3_000), redirect: 'error',
  });
  if (!response.ok) throw new Error('Unable to verify current Foundry pull request');
  const pr = await response.json() as {
    number?: number; state?: string; merged?: boolean;
    head?: { ref?: string; sha?: string; repo?: { full_name?: string } };
    base?: { ref?: string; sha?: string; repo?: { full_name?: string } };
  };
  if (pr.number !== PR || pr.state !== 'open' || pr.merged !== false
      || pr.head?.ref !== BRANCH || pr.head.sha !== binding.headSha || pr.head.repo?.full_name !== REPO
      || pr.base?.ref !== 'main' || pr.base.sha !== binding.baseSha || pr.base.repo?.full_name !== REPO) {
    throw new Error('The reviewed Foundry pull request revision is no longer current');
  }
}

export async function verifyHostedFoundryDatabase(query: QueryFunction): Promise<void> {
  const { rows } = await query<{ scoped: boolean }>(
    `SELECT current_database() = 'postgres' AND session_user = $1::name AND current_user = $1::name
            AND current_setting('server_version_num')::int / 10000 = 17
            AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolinherit)
            AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = r.oid)
            AND NOT pg_has_role(current_user, 'pg_read_all_data', 'MEMBER')
            AND NOT pg_has_role(current_user, 'pg_write_all_data', 'MEMBER')
            AND NOT has_schema_privilege(current_user, 'comind', 'CREATE')
            AND NOT has_schema_privilege(current_user, 'comind_pm', 'CREATE')
            AND NOT has_table_privilege(current_user, 'comind.cm_foundry_authorization_request', 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
            AND NOT has_any_column_privilege(current_user, 'comind.cm_foundry_authorization_request', 'INSERT,UPDATE')
            AND NOT has_table_privilege(current_user, 'comind.cm_foundry_authorization_decision', 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
            AND NOT has_any_column_privilege(current_user, 'comind.cm_foundry_authorization_decision', 'INSERT,UPDATE')
            AND NOT has_table_privilege(current_user, 'comind.cm_foundry_capability_grant', 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
            AND NOT has_any_column_privilege(current_user, 'comind.cm_foundry_capability_grant', 'INSERT,UPDATE')
            AND NOT has_function_privilege(current_user, 'comind.cm_foundry_claim_work(text,integer)', 'EXECUTE')
            AS scoped
       FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`,
    [FOUNDRY_HOST_DB_ROLE],
  );
  if (rows[0]?.scoped !== true) throw new Error('Foundry rejected an unscoped Test database identity');
}

// Recheck at dispatch and again after the deterministic adapter, before commit.
// The lease update sees the same authority snapshot as its exact row selection.
const AUTHORIZED_TASK = `
  SELECT ar.task_id
    FROM comind.cm_foundry_authorization_request ar
    JOIN comind.cm_foundry_authorization_decision d USING (authorization_request_id)
    JOIN comind.cm_foundry_agent_profile p ON p.profile_id = ar.requesting_profile_id
    JOIN comind.cm_foundry_capability c ON c.capability_id = ar.capability_id
    JOIN comind.cm_foundry_capability_grant g
      ON g.profile_id = p.profile_id AND g.capability_id = c.capability_id AND g.project_id = ar.project_id
    JOIN comind.cm_project cp ON cp.project_id = ar.project_id AND cp.org_id = p.org_id
    JOIN comind.cm_actor a ON a.actor_id = d.decided_by_actor_id AND a.org_id = p.org_id AND a.kind = 'person'
   WHERE ar.task_id = $1::uuid AND ar.project_id = $2::uuid AND p.profile_id = $3::uuid
     AND c.capability_code = $4::text AND d.authorization_decision_id = $5::uuid
     AND ar.target_ref = $6::text AND g.grant_id = $7::uuid
     AND ar.requesting_actor_id = p.actor_id AND p.status = 'active'
     AND ar.status = 'approved' AND ar.environment = 'isolated'
     AND ar.target_kind = 'repository' AND ar.authority_level = 'C1'
     AND c.adapter = 'lifecycle_test' AND c.action = 'verify_lifecycle' AND NOT c.cost_bearing AND c.max_authority = 'C1'
     AND d.decision = 'approved' AND d.decided_by_actor_id <> ar.requesting_actor_id
     AND d.decided_by_actor_id = g.granted_by_actor_id
     AND d.decided_at <= clock_timestamp() AND d.decided_at > clock_timestamp() - interval '10 minutes'
     AND ar.expires_at > clock_timestamp() AND d.effective_until > clock_timestamp()
     AND g.org_id = p.org_id AND g.environment = 'isolated' AND g.authority_ceiling = 'C1'
     AND g.granted_at <= clock_timestamp() AND g.expires_at > clock_timestamp() AND g.revoked_at IS NULL
     AND g.scope = jsonb_build_object('max_tasks', 1, 'synthetic_only', true, 'target_refs', jsonb_build_array($6::text))
     AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(ar.evidence_refs) e
        WHERE e->>'kind' = 'comind.foundry.test-clear.v1' AND e @> $8::jsonb
     )
     AND 1 = (
       SELECT count(*) FROM jsonb_array_elements(ar.evidence_refs) e
        WHERE e->>'kind' = 'comind.foundry.test-clear.v1'
     )`;

function authorityValues(b: HostedFoundryBinding) {
  return [b.taskId, b.projectId, b.profileId, b.capabilityCode,
    b.authorizationDecisionId, b.targetRef, b.grantId, JSON.stringify(requiredClearEvidence(b))];
}

export async function verifyHostedFoundryAdmission(query: QueryFunction, binding: HostedFoundryBinding) {
  const authority = await query(AUTHORIZED_TASK, authorityValues(binding));
  if (authority.rows.length !== 1) throw new Error('Foundry requires a fresh, independently recorded Test CLEAR and scoped grant');
}

export async function executeHostedFoundryTestTask(
  pool: Pool, candidate: HostedFoundryBinding,
  workflow: { workflowId: string; runId: string; workerId: string },
  cutoff: number,
  verifyRevision = verifyHostedFoundryRevision,
) {
  const binding = readHostedFoundryBinding(JSON.stringify(candidate));
  if (workflow.workflowId !== hostedFoundryWorkflowId(binding.taskId) || !/^[0-9a-f-]{36}$/.test(workflow.runId)
      || !/^foundry-ops-001-[0-9a-f-]{36}$/.test(workflow.workerId)) {
    throw new Error('Foundry rejected an unbound workflow execution');
  }
  function requireOpenWindow() {
    if (!Number.isFinite(cutoff) || Date.now() >= cutoff - FOUNDRY_HOST_DRAIN_MS) {
      throw new Error('Foundry Test admission is closed');
    }
  }
  requireOpenWindow();
  const values = authorityValues(binding);
  return runDeterministicFoundryTestTask(pool, binding, workflow, {
    open: verifyHostedFoundryDatabase,
    authority(query) {
      return {
        require(governance, egress) {
          if (egress) throw new Error('Foundry Test task cannot request RuleBook egress');
          return runRequiredRulebookOperationalPreflight({
            governance,
            evaluator: {
              async evaluate(controlKey, context, record) {
                const result = await query<{ decision: RulebookExecutionDecision }>(
                  'SELECT comind.cm_foundry_569_rulebook($1::text, $2::jsonb, $3::boolean) AS decision',
                  [controlKey, JSON.stringify(context), record],
                );
                if (result.rows.length !== 1) throw new Error('Missing Foundry Test RuleBook result');
                return result.rows[0].decision;
              },
            },
          });
        },
      };
    },
    async claim(query) {
      await verifyRevision(binding);
      requireOpenWindow();
      const claim = await query<{ task_id: string; lease_token: string; fencing_epoch: string }>(
        `WITH authorized AS MATERIALIZED (${AUTHORIZED_TASK}),
         eligible AS MATERIALIZED (
           SELECT l.task_id FROM comind.cm_foundry_work_lease l
           JOIN comind.cm_task t USING (task_id) JOIN authorized a USING (task_id)
           WHERE l.task_id = $1::uuid AND t.project_id = $2::uuid AND t.status = 'todo'
             AND l.state = 'ready' AND l.attempt_count = 0 AND l.max_attempts = 1
             AND l.fencing_epoch = 0 AND l.not_before <= clock_timestamp()
           FOR UPDATE OF l, t SKIP LOCKED
         ), claimed AS (
           UPDATE comind.cm_foundry_work_lease l
           SET state = 'leased', worker_instance_id = $9::text, lease_token = gen_random_uuid(),
               lease_expires_at = clock_timestamp() + interval '30 seconds', attempt_count = 1,
               fencing_epoch = 1, first_claimed_at = clock_timestamp(), last_claimed_at = clock_timestamp(),
               updated_at = clock_timestamp()
           FROM eligible e WHERE l.task_id = e.task_id
           RETURNING l.task_id, l.lease_token, l.fencing_epoch, l.worker_instance_id
         ), event AS (
           INSERT INTO comind.cm_foundry_work_lease_event(task_id,event_type,fencing_epoch,worker_instance_id)
           SELECT task_id,'claimed',fencing_epoch,worker_instance_id FROM claimed RETURNING task_id
         )
         SELECT c.task_id::text, c.lease_token::text, c.fencing_epoch::text FROM claimed c JOIN event USING (task_id)`,
        [...values, workflow.workerId],
      );
      if (claim.rows.length !== 1) throw new Error('Foundry Test exact claim denied by current CLEAR, grant or lease');
      return claim.rows;
    },
    async beforeFinalize(query) {
      requireOpenWindow();
      await verifyHostedFoundryAdmission(query, binding);
    },
  });
}
