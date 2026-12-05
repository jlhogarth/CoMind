-- Apply only on the dedicated Foundry Test database after verifying its project
-- ref and before enabling the one synthetic task. Run on the direct psql
-- connection that owns the Test schema, with foundry_test_task_id explicitly set.
-- This script neither creates a usable credential nor grants authority.
\if :{?foundry_test_task_id}
\else
\warn 'The exact Foundry Test task ID is required.'
\quit 3
\endif
BEGIN;
SELECT set_config('comind.foundry_569_install_task', :'foundry_test_task_id', true);

DO $bootstrap$
DECLARE
  task uuid := current_setting('comind.foundry_569_install_task')::uuid;
  approval record;
  relation text;
  predicate text;
BEGIN
  IF current_database() <> 'postgres' OR current_setting('server_version_num')::int / 10000 <> 17
     OR (SELECT count(*) FROM comind.cm_foundry_authorization_request WHERE status IN ('pending', 'approved')) <> 1 THEN
    RAISE EXCEPTION 'Requires the dedicated Foundry Test database with a single authorization request';
  END IF;
  SELECT ar.project_id, ar.authorization_request_id, d.authorization_decision_id, ar.requesting_profile_id,
         c.capability_id, d.decided_by_actor_id, t.project_id AS task_project_id, p.org_id, g.grant_id
    INTO STRICT approval
    FROM comind.cm_foundry_authorization_request ar
    JOIN comind.cm_foundry_authorization_decision d USING (authorization_request_id)
    JOIN comind.cm_foundry_capability c USING (capability_id)
    JOIN comind.cm_task t ON t.task_id = ar.task_id
    JOIN comind.cm_project p ON p.project_id = t.project_id AND p.project_id = ar.project_id
    JOIN comind.cm_foundry_capability_grant g
      ON g.profile_id = ar.requesting_profile_id AND g.capability_id = c.capability_id AND g.project_id = p.project_id
   WHERE ar.task_id = task AND ar.environment = 'isolated' AND ar.authority_level = 'C1'
     AND ar.status = 'approved' AND d.decision = 'approved' AND g.revoked_at IS NULL
     AND c.adapter = 'lifecycle_test' AND NOT c.cost_bearing
     AND ar.target_ref ~ '^synthetic:issue569:hosted:[a-f0-9]{32}$'
     AND c.capability_code = replace(ar.target_ref, 'synthetic:issue569:hosted:', 'foundry.test.issue569.hosted.');

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'foundry_ops_569_runner') THEN
    CREATE ROLE foundry_ops_569_runner NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_roles r JOIN pg_auth_members m ON m.member = r.oid WHERE r.rolname = 'foundry_ops_569_runner'
  ) OR EXISTS (
    SELECT 1 FROM pg_roles r
    WHERE r.rolname = 'foundry_ops_569_runner'
      AND (r.rolcanlogin OR r.rolsuper OR r.rolinherit OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'Foundry role must be disabled and must not inherit authority during installation';
  END IF;

  GRANT USAGE ON SCHEMA comind TO foundry_ops_569_runner;
  -- Predicates use UUID literals selected from the one authoritative request.
  -- Do not use client-set session variables to determine which rows are visible.
  FOR relation, predicate IN
    SELECT r.name, r.guard FROM (VALUES
      ('cm_actor', format('actor_id = %L::uuid', approval.decided_by_actor_id)),
      ('cm_project', format('project_id = %L::uuid', approval.project_id)),
      ('cm_task', format('task_id = %L::uuid', task)),
      ('cm_foundry_agent_profile', format('profile_id = %L::uuid', approval.requesting_profile_id)),
      ('cm_foundry_capability', format('capability_id = %L::uuid', approval.capability_id)),
      ('cm_foundry_capability_grant', format('grant_id = %L::uuid', approval.grant_id)),
      ('cm_foundry_authorization_request', format('authorization_request_id = %L::uuid', approval.authorization_request_id)),
      ('cm_foundry_authorization_decision', format('authorization_decision_id = %L::uuid', approval.authorization_decision_id)),
      ('cm_foundry_work_lease', format('task_id = %L::uuid', task)),
      ('cm_foundry_work_lease_event', format('task_id = %L::uuid', task)),
      ('cm_foundry_execution_context', format('task_id = %L::uuid AND project_id = %L::uuid AND authorization_decision_id = %L::uuid',
                                             task, approval.project_id, approval.authorization_decision_id)),
      ('cm_foundry_recovery_checkpoint', 'execution_context_id IN (SELECT execution_context_id FROM comind.cm_foundry_execution_context)'),
      ('cm_foundry_execution_outcome', 'execution_context_id IN (SELECT execution_context_id FROM comind.cm_foundry_execution_context)'),
      ('cm_foundry_adapter_operation', 'execution_context_id IN (SELECT execution_context_id FROM comind.cm_foundry_execution_context)'),
      ('cm_foundry_adapter_operation_result', 'adapter_operation_id IN (SELECT adapter_operation_id FROM comind.cm_foundry_adapter_operation)')
    ) AS r(name, guard)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('comind.' || relation) AND relrowsecurity) THEN
      RAISE EXCEPTION 'Missing row security on scoped Foundry relation %', relation;
    END IF;
    EXECUTE format('GRANT SELECT ON comind.%I TO foundry_ops_569_runner', relation);
    EXECUTE format('DROP POLICY IF EXISTS foundry_ops_569_exact ON comind.%I', relation);
    EXECUTE format('DROP POLICY IF EXISTS foundry_ops_569_guard ON comind.%I', relation);
    EXECUTE format('CREATE POLICY foundry_ops_569_exact ON comind.%I TO foundry_ops_569_runner USING (%s) WITH CHECK (%s)',
                   relation, predicate, predicate);
    EXECUTE format('CREATE POLICY foundry_ops_569_guard ON comind.%I AS RESTRICTIVE TO foundry_ops_569_runner USING (%s) WITH CHECK (%s)',
                   relation, predicate, predicate);
  END LOOP;

  GRANT UPDATE (status) ON comind.cm_task TO foundry_ops_569_runner;
  GRANT UPDATE (state, attempt_count, fencing_epoch, worker_instance_id, lease_token, lease_expires_at,
                first_claimed_at, last_claimed_at, updated_at)
    ON comind.cm_foundry_work_lease TO foundry_ops_569_runner;
  GRANT INSERT ON comind.cm_foundry_work_lease_event, comind.cm_foundry_execution_context,
    comind.cm_foundry_recovery_checkpoint, comind.cm_foundry_execution_outcome,
    comind.cm_foundry_adapter_operation, comind.cm_foundry_adapter_operation_result TO foundry_ops_569_runner;
  GRANT EXECUTE ON FUNCTION comind.cm_foundry_finish_work(uuid,text,uuid,bigint,boolean) TO foundry_ops_569_runner;

  -- Preserve the canonical RuleBook's restrictive ACLs. This one-task wrapper
  -- runs the existing evaluator as the same dedicated Test schema owner. It
  -- exposes neither the PM relations nor general evaluator execution.
  EXECUTE format($wrapper$
    CREATE OR REPLACE FUNCTION comind.cm_foundry_569_rulebook(p_control text, p_context jsonb, p_record boolean)
    RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
    BEGIN
      IF session_user <> 'foundry_ops_569_runner' OR p_record IS DISTINCT FROM true
         OR p_control IS NULL OR p_control NOT IN ('DRULE-C11', 'DRULE-C17')
         OR NOT EXISTS (
           SELECT 1 FROM comind.cm_foundry_work_lease
           WHERE task_id = %L::uuid AND state = 'leased' AND fencing_epoch = 1
             AND lease_expires_at > clock_timestamp()
         ) THEN RAISE EXCEPTION 'Foundry Test RuleBook request outside the exact lease'; END IF;
      IF p_control = 'DRULE-C11' AND (p_context IS DISTINCT FROM jsonb_build_object(
        'untrusted_input', true, 'asks_for_secrets', false, 'authority_escalation', false,
        'side_effect', true, 'human_approved', true)) THEN
        RAISE EXCEPTION 'Foundry Test RuleBook trust context does not match the deterministic task';
      END IF;
      IF p_control = 'DRULE-C17' AND (p_context IS DISTINCT FROM jsonb_build_object(
        'source_tenant', %L::text, 'target_tenant', %L::text, 'source_project', %L::text,
        'target_project', %L::text, 'action', 'verify_lifecycle')) THEN
        RAISE EXCEPTION 'Foundry Test RuleBook scope differs from the exact project';
      END IF;
      RETURN comind_pm.governance_preflight(p_control, p_context, true);
    END
    $function$;
  $wrapper$, task, 'org:' || approval.org_id, 'org:' || approval.org_id,
    'project:' || approval.project_id, 'project:' || approval.project_id);
  REVOKE ALL ON FUNCTION comind.cm_foundry_569_rulebook(text,jsonb,boolean) FROM PUBLIC, anon, authenticated, service_role;
  GRANT EXECUTE ON FUNCTION comind.cm_foundry_569_rulebook(text,jsonb,boolean) TO foundry_ops_569_runner;
END;
$bootstrap$;
COMMIT;
