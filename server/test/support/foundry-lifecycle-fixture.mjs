import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function createFoundryLifecycleFixture(query, label, {
  issue = 169, taskStatus = 'in_progress', boundedDecision = false,
} = {}) {
  const prefix = `issue${issue}`;
  const title = `Issue ${issue}`;
  const one = async (sql, params) => {
    const { rows } = await query(sql, params);
    assert.equal(rows.length, 1);
    return rows[0];
  };
  const suffix = randomUUID().replaceAll('-', '');
  const org = await one(
    `INSERT INTO comind.cm_org (name, slug)
     VALUES ($1::text, $2::text) RETURNING org_id::text AS id`,
    [`${title} ${label} ${suffix}`, `${prefix}-${label}-${suffix}`]
  );
  const approver = await one(
    `INSERT INTO comind.cm_actor (org_id, kind, handle, display_name)
     VALUES ($1::uuid, 'person', $2::text, 'Foundry proof approver')
     RETURNING actor_id::text AS id`,
    [org.id, `${prefix}-approver-${suffix}`]
  );
  const agentActor = await one(
    `INSERT INTO comind.cm_actor (org_id, kind, handle, display_name)
     VALUES ($1::uuid, 'agent', $2::text, 'Foundry lifecycle proof agent')
     RETURNING actor_id::text AS id`,
    [org.id, `${prefix}-agent-${suffix}`]
  );
  const agent = await one(
    `INSERT INTO comind.cm_agent (org_id, name, description)
     VALUES ($1::uuid, $2::text, 'Bounded Foundry lifecycle proof')
     RETURNING agent_id::text AS id`,
    [org.id, `${title} lifecycle agent ${suffix}`]
  );
  const project = await one(
    `INSERT INTO comind.cm_project (org_id, title, slug, created_by)
     VALUES ($1::uuid, $2::text, $3::text, $4::uuid)
     RETURNING project_id::text AS id`,
    [org.id, `${title} ${label}`, `${prefix}-project-${suffix}`, approver.id]
  );
  const task = await one(
    `INSERT INTO comind.cm_task (project_id, title, status)
     VALUES ($1::uuid, $2::text, $3::text)
     RETURNING task_id::text AS id`,
    [project.id, `${title} ${label} task`, taskStatus]
  );
  const profile = await one(
    `INSERT INTO comind.cm_foundry_agent_profile (
       agent_id, actor_id, org_id, role_code, display_name,
       authority_floor, authority_ceiling, instruction_version,
       runtime_defaults, competencies, status, activated_at
     ) VALUES (
       $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text,
       'C0', 'C1', 'foundry-lifecycle-fixture-v1', '{}'::jsonb, '[]'::jsonb, 'active', NOW()
     ) RETURNING profile_id::text AS id`,
    [agent.id, agentActor.id, org.id, `${prefix}_${label}`, `${title} ${label}`]
  );
  const capabilityCode = `foundry.test.${prefix}.${label}.${suffix}`;
  const capability = await one(
    `INSERT INTO comind.cm_foundry_capability (
       capability_code, description, action, target_kind, max_authority,
       risk_class, cost_bearing, adapter
     ) VALUES ($1::text, 'Foundry terminal lifecycle proof', 'verify_lifecycle',
       'repository', 'C1', 'low', false, 'lifecycle_test')
     RETURNING capability_id::text AS id`,
    [capabilityCode]
  );
  const targetRef = `synthetic:${prefix}:${label}:${suffix}`;
  await query(
    `INSERT INTO comind.cm_foundry_capability_grant (
       profile_id, capability_id, org_id, project_id, environment,
       authority_ceiling, scope, granted_by_actor_id, grant_reason, expires_at
     ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'isolated',
       'C1', $5::jsonb, $6::uuid, 'Isolated Foundry lifecycle proof', clock_timestamp() + interval '5 minutes')`,
    [
      profile.id,
      capability.id,
      org.id,
      project.id,
      JSON.stringify({ max_tasks: 1, synthetic_only: true, target_refs: [targetRef] }),
      approver.id,
    ]
  );
  const authorizationRequest = await one(
    `INSERT INTO comind.cm_foundry_authorization_request (
       requesting_profile_id, requesting_actor_id, capability_id,
       project_id, task_id, authority_level, environment,
       target_kind, target_ref, reason, status
     ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
       'C1', 'isolated', 'repository', $6::text,
       'Isolated Foundry terminal lifecycle proof', 'approved')
     RETURNING authorization_request_id::text AS id`,
    [profile.id, agentActor.id, capability.id, project.id, task.id, targetRef]
  );
  const decision = await one(
    `INSERT INTO comind.cm_foundry_authorization_decision (
       authorization_request_id, decision, decided_by_actor_id, decision_basis, effective_until
     ) VALUES ($1::uuid, 'approved', $2::uuid, 'Isolated Foundry proof',
       CASE WHEN $3::boolean THEN clock_timestamp() + interval '3 minutes' ELSE NULL END)
     RETURNING authorization_decision_id::text AS id`,
    [authorizationRequest.id, approver.id, boundedDecision]
  );
  await query(
    `INSERT INTO comind.cm_foundry_work_lease (task_id, max_attempts)
     VALUES ($1::uuid, 1)`,
    [task.id]
  );
  return { org, approver, agentActor, agent, project, task, profile, capability, capabilityCode, targetRef, decision };
}
