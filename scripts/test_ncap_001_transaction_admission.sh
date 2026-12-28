#!/usr/bin/env bash
set -euo pipefail
repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
: "${DATABASE_URL:?An isolated local comind_ci DATABASE_URL is required}"
DATABASE_URL="${DATABASE_URL}" python3 <<'PY'
import os
from urllib.parse import urlparse
u = urlparse(os.environ['DATABASE_URL'])
if u.scheme not in ('postgres','postgresql') or u.hostname not in ('localhost','127.0.0.1','::1','db') or u.path != '/comind_ci':
    raise SystemExit('Refusing to run NCAP fixtures outside isolated local comind_ci')
PY
test "$(psql "${DATABASE_URL}" -X -Atc 'SELECT current_database()')" = comind_ci
server_version="$(psql "${DATABASE_URL}" -X -Atc 'SHOW server_version_num')"
test "$((server_version / 10000))" -eq 17
printf 'Isolated NCAP database is PostgreSQL %s\n' "$server_version"

# Reuse the accepted complete PostgreSQL 17 Test substrate and its own proofs.
bash "${repository_root}/scripts/test_cint_finops_003_provider_runtime_bridge.sh"
for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
    -f "${repository_root}/db/migrations/20261129_001_ncap_test_transaction_admission.sql"
done
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/verify_20261129_001_ncap_test_transaction_admission.sql"
for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
    -f "${repository_root}/db/migrations/20261129_002_ncap_dispatch_claim_serialization.sql"
done
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/verify_20261129_002_ncap_dispatch_claim_serialization.sql"
for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
    -f "${repository_root}/db/migrations/20261130_001_ncap_test_assistant_settlement.sql"
done
for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
    -f "${repository_root}/db/migrations/20261130_002_ncap_test_settlement_recovery.sql"
done
for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
    -f "${repository_root}/db/migrations/20261130_003_ncap_test_dispatch_recovery.sql"
done
dispatch_verifier="${repository_root}/db/migrations/verify_20261130_004_ncap_dispatch_approval_recheck.sql"
if previous_dispatch_result=$(psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -f "${dispatch_verifier}" 2>&1); then
  echo 'NCAP dispatch approval recheck verifier accepted the previous function' >&2
  exit 1
fi
if [[ "${previous_dispatch_result}" != *'NCAP dispatch approval recheck body or security configuration differs from 20261130_004'* ]]; then
  printf '%s\n' "${previous_dispatch_result}" >&2
  exit 1
fi
for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
    -f "${repository_root}/db/migrations/20261130_004_ncap_dispatch_approval_recheck.sql"
done
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -f "${dispatch_verifier}"

for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
    -f "${repository_root}/db/migrations/20261206_001_ncap_proposal_approver.sql"
done
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/verify_20261206_001_ncap_proposal_approver.sql"

for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -f "${repository_root}/db/migrations/20261208_001_ncap_memory_pair.sql"
done
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -f "${repository_root}/db/migrations/verify_20261208_001_ncap_memory_pair.sql"

for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -f "${repository_root}/db/migrations/20261210_001_ncap_test_grant_window.sql"
done
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -f "${repository_root}/db/migrations/verify_20261210_001_ncap_test_grant_window.sql"

for _ in 1 2; do
  psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -f "${repository_root}/db/migrations/20261228_001_ncap_native_test_binding.sql"
done
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -f "${repository_root}/db/migrations/verify_20261228_001_ncap_native_test_binding.sql"

psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -v test_sha="${GITHUB_SHA:-$(git -C "${repository_root}" rev-parse HEAD)}" <<'SQL'
SELECT set_config('ncap.fixture_revision', :'test_sha', false);
CREATE TABLE public.ncap_ci_fixture (name text PRIMARY KEY, proposal_id uuid NOT NULL);
DO $$
DECLARE
  v_project uuid;
  v_org uuid;
  v_person uuid;
  v_delegate uuid;
  v_capability uuid;
  v_delegated_capability uuid;
  v_grant_expiry timestamptz;
  v_provider bigint;
  v_envelope bigint;
  v_binding uuid;
  v_conversation uuid;
  v_proposal uuid;
  v_request uuid;
  v_decision uuid;
  v_case record;
  v_denied boolean;
  v_dispatch record;
BEGIN
  SELECT project_id,org_id INTO v_project,v_org FROM comind.cm_project
    WHERE project_code='CINT'::citext;
  SELECT id INTO v_provider FROM public.comind_service_providers WHERE provider_code='openai';
  INSERT INTO comind.cm_actor(org_id,kind,handle,display_name)
    VALUES(v_org,'person','ncap-ci-'||gen_random_uuid()::text,'Synthetic NCAP owner')
    RETURNING actor_id INTO v_person;
  INSERT INTO comind.cm_org_member(org_id,actor_id,role)
    VALUES(v_org,v_person,'owner');
  INSERT INTO comind.cm_foundry_capability
    (capability_code,description,action,target_kind,max_authority,risk_class,cost_bearing,adapter)
    VALUES ('ncap.test.cash.'||replace(gen_random_uuid()::text,'-',''),
      'Isolated Test cash approval','admit','paid_api_proposal','C2','moderate',true,'ncap.test')
    RETURNING capability_id INTO v_capability;
  INSERT INTO comind.cm_actor(org_id,kind,handle,display_name)
    VALUES(v_org,'person','ncap-ci-delegate-'||gen_random_uuid()::text,'Synthetic NCAP proposal approver')
    RETURNING actor_id INTO v_delegate;
  SELECT capability_id INTO STRICT v_delegated_capability FROM comind.cm_foundry_capability
    WHERE capability_code = 'ncap.test.one_response';
  FOR v_case IN SELECT * FROM (VALUES
    ('race','synthetic-model','group',10.00,6.00,2),
    ('hosted-http','gpt-6-luna','single',0.01,0.01,1),
    ('member-change-race','synthetic-model','single',1.00,1.00,1),
    ('dispatch-approval','synthetic-model','single',1.00,1.00,1),
    ('delegate-memory','gpt-6-luna','group',1.00,0.50,2),
    ('delegate-native','gpt-6-luna','group',0.02,0.01,2),
    ('delegate-bootstrap','gpt-6-luna','single',0.01,0.01,1),
    ('delegate-approved','gpt-6-luna','single',0.01,0.01,1),
    ('delegate-revoked','gpt-6-luna','single',0.01,0.01,1),
    ('delegate-unbound','gpt-6-luna','single',0.01,0.01,1)
  ) AS cases(name,model,scope_kind,cap,request_cap,request_limit)
  LOOP
    INSERT INTO public.comind_workflow_cost_envelopes
      (objective,environment,soft_limit_amount,hard_limit_amount,
       permitted_provider_codes,stop_conditions,status)
      VALUES ('Synthetic NCAP Test ' || v_case.name,'test',v_case.cap*0.8,v_case.cap,
        '["openai"]'::jsonb,'["stop at Test scope limit"]'::jsonb,'authorized')
      RETURNING id INTO v_envelope;
    INSERT INTO comind.cm_conversation (org_id,project_id,source,title)
      VALUES(v_org,v_project,'synthetic_ncap_ci','Synthetic NCAP Test ' || v_case.name)
      RETURNING conv_id INTO v_conversation;
    SELECT comind.cm_bind_budget_authority_envelope(
      v_envelope,'conversation',v_project,NULL,NULL,NULL,v_conversation) INTO v_binding;
    INSERT INTO comind.cm_paid_api_access_proposal
      (project_id,purpose,expected_benefit,success_criteria,provider_id,model_or_service,
       pricing_source_url,pricing_verified_at,pricing_snapshot,expected_cost,max_spend,
       max_requests,max_input_tokens,max_output_tokens,max_total_tokens,max_tool_calls,
       max_retries,stop_conditions,proposal_status)
      VALUES(v_project,'Synthetic NCAP Test','Verify scoped admission',
        '["verify the exact synthetic scope"]'::jsonb,v_provider,v_case.model,
        'https://example.invalid/ncap-fixture',clock_timestamp(),
        '{"synthetic":true}'::jsonb,0,v_case.cap,v_case.request_limit,1000,
        CASE WHEN v_case.name LIKE 'delegate-%' THEN 64 ELSE 1000 END,
        CASE WHEN v_case.name LIKE 'delegate-%' THEN 1064 ELSE 2000 END,CASE WHEN v_case.name='delegate-memory' THEN 4 ELSE 0 END,0,
        '["bounded Test"]'::jsonb,'draft')
      RETURNING proposal_id INTO v_proposal;
    INSERT INTO comind.cm_foundry_authorization_request
      (requesting_actor_id,capability_id,project_id,authority_level,environment,
       target_kind,target_ref,reason,status,expires_at)
      VALUES(v_person,
        CASE WHEN v_case.name='delegate-memory' THEN (SELECT capability_id FROM comind.cm_foundry_capability WHERE capability_code='ncap.test.memory_pair') WHEN v_case.name='delegate-native' THEN (SELECT capability_id FROM comind.cm_foundry_capability WHERE capability_code='ncap.test.conversations') WHEN v_case.name LIKE 'delegate-%' THEN v_delegated_capability ELSE v_capability END,
        v_project,'C2','isolated','paid_api_proposal',
        v_proposal::text,'Synthetic Test only','approved',clock_timestamp()+interval '1 hour')
      RETURNING authorization_request_id INTO v_request;
    IF v_case.name='delegate-bootstrap' THEN
      UPDATE comind.cm_foundry_authorization_request
        SET evidence_refs=jsonb_build_array('github:commit:' || current_setting('ncap.fixture_revision'))
        WHERE authorization_request_id=v_request;
    ELSIF v_case.name='delegate-native' THEN
      UPDATE comind.cm_foundry_authorization_request
        SET evidence_refs=jsonb_build_array('github:commit:' || current_setting('ncap.fixture_revision'),
          'synthetic-ncap-retention-ci')
        WHERE authorization_request_id=v_request;
    END IF;
    INSERT INTO comind.cm_foundry_authorization_decision
      (authorization_request_id,decision,decided_by_actor_id,decision_basis,effective_until)
      VALUES(v_request,'approved',
        CASE WHEN v_case.name LIKE 'delegate-%' THEN v_delegate ELSE v_person END,
        'Synthetic bounded approval',clock_timestamp()+interval '1 hour')
      RETURNING authorization_decision_id INTO v_decision;
    UPDATE comind.cm_paid_api_access_proposal SET
      proposal_status='approved',authorization_request_id=v_request,
      authorization_decision_id=v_decision,approved_at=clock_timestamp(),
      approval_expires_at=clock_timestamp()+CASE WHEN v_case.name='dispatch-approval'
        THEN interval '10 seconds' WHEN v_case.name='delegate-memory'
        THEN interval '24 hours' WHEN v_case.name LIKE 'delegate-%'
        THEN interval '15 minutes' ELSE interval '1 hour' END,
      approval_source_system='synthetic_ci',approval_source_ref='ncap-ci'
      WHERE proposal_id=v_proposal;
    INSERT INTO comind.cm_ncap_test_control
      (proposal_id,binding_id,authorization_decision_id,scope_kind,funding_kind,
       api_organization_id,api_project_id,max_request_usd,max_parallel,
       starts_at,expires_at)
      VALUES(v_proposal,v_binding,v_decision,v_case.scope_kind,'cash',
       'synthetic-org','synthetic-project',v_case.request_cap,CASE WHEN v_case.name IN ('delegate-memory','delegate-native') THEN 1 ELSE v_case.request_limit END,
       clock_timestamp()-interval '1 minute',clock_timestamp()+interval '10 minutes');
    IF v_case.name IN ('delegate-bootstrap', 'delegate-approved', 'delegate-revoked', 'delegate-memory', 'delegate-native') THEN
      v_grant_expiry := clock_timestamp()+interval '20 minutes';
      INSERT INTO comind.cm_ncap_test_proposal_approver
        (proposal_id,approver_actor_id,authority_ref,expires_at)
      VALUES (v_proposal,v_delegate,'synthetic-ncap-ci',v_grant_expiry);
    END IF;
    IF v_case.name='delegate-native' THEN
      UPDATE comind.cm_ncap_test_control SET expires_at=clock_timestamp()+interval '2 minutes'
        WHERE proposal_id=v_proposal;
      INSERT INTO comind.cm_ncap_native_test_binding
        (conversation_id,proposal_id,provider_conversation_id,api_organization_id,api_project_id,
         tenant_key,project_scope_key,revision,credential_digest,retention_approval_ref,retention_expires_at,state)
      VALUES(v_conversation,v_proposal,'conv_synthetic_ncap_ci','synthetic-org','synthetic-project',
        'org:'||v_org,'project:'||v_project,current_setting('ncap.fixture_revision'),repeat('0',64),
        'synthetic-ncap-retention-ci',clock_timestamp()+interval '12 minutes','active');
    END IF;
    INSERT INTO public.ncap_ci_fixture VALUES(v_case.name,v_proposal);
  END LOOP;
  SELECT proposal_id INTO STRICT v_proposal FROM public.ncap_ci_fixture WHERE name = 'race';
  SELECT binding_id INTO STRICT v_binding FROM comind.cm_ncap_test_control
    WHERE proposal_id = v_proposal;
  SELECT envelope_id INTO STRICT v_envelope FROM comind.cm_budget_authority_binding
    WHERE binding_id = v_binding;

  -- An otherwise approved decision from a person needs current owner membership.
  DELETE FROM comind.cm_org_member WHERE org_id = v_org AND actor_id = v_person;
  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      'sha256:'||repeat('0',64),'responses.create','root','synthetic-model',
      1,100,100,0,'synthetic-org','synthetic-project');
    RAISE EXCEPTION 'Person without owner membership admitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Exact current human Test cash approval is missing' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM comind.cm_ncap_test_claim WHERE proposal_id = v_proposal)
    OR EXISTS (SELECT 1 FROM comind.cm_paid_api_execution WHERE proposal_id = v_proposal)
    OR EXISTS (SELECT 1 FROM public.comind_cost_reservations WHERE envelope_id = v_envelope) THEN
    RAISE EXCEPTION 'Missing owner denial persisted a claim, execution, or reservation';
  END IF;
  INSERT INTO comind.cm_org_member(org_id,actor_id,role) VALUES(v_org,v_person,'owner');
  RAISE NOTICE 'NCAP denied Test admission without owner membership before any reservation';

  -- Denials must leave no paid reservation, execution or claim.
  v_denied := false;
  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      'sha256:'||repeat('a',64),'responses.create','root','synthetic-model',
      1,100,100,0,'wrong-org','synthetic-project');
  EXCEPTION WHEN OTHERS THEN v_denied := true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Wrong organization admitted'; END IF;
  v_denied := false;
  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      'sha256:'||repeat('b',64),'responses.create','root','synthetic-model',
      7,100,100,0,'synthetic-org','synthetic-project');
  EXCEPTION WHEN OTHERS THEN v_denied := true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Per-request ceiling admitted'; END IF;
  v_denied := false;
  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      'sha256:'||repeat('c',64),'responses.create','root','synthetic-model',
      1,100,100,0,'synthetic-org','wrong-project');
  EXCEPTION WHEN OTHERS THEN v_denied := true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Wrong project admitted'; END IF;
  UPDATE comind.cm_ncap_test_control SET funding_kind='grant' WHERE proposal_id=v_proposal;
  v_denied := false;
  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      'sha256:'||repeat('f',64),'responses.create','root','synthetic-model',
      1,100,100,0,'synthetic-org','synthetic-project');
  EXCEPTION WHEN OTHERS THEN v_denied := true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Unverified grant route admitted'; END IF;
  UPDATE comind.cm_ncap_test_control SET funding_kind='cash' WHERE proposal_id=v_proposal;
  IF EXISTS(SELECT 1 FROM comind.cm_ncap_test_claim WHERE proposal_id=v_proposal) THEN
    RAISE EXCEPTION 'Denied Test request persisted a claim';
  END IF;

  SELECT proposal_id INTO STRICT v_proposal FROM public.ncap_ci_fixture WHERE name = 'dispatch-approval';
  SELECT * INTO STRICT v_dispatch FROM comind.cm_ncap_admit_test_request(v_proposal,
    'sha256:'||repeat('9',64),'responses.create','root','synthetic-model',
    1,100,100,0,'synthetic-org','synthetic-project');
  UPDATE comind.cm_org_member SET role='member' WHERE org_id=v_org AND actor_id=v_person;
  IF comind.cm_ncap_claim_test_dispatch(v_dispatch.execution_id,v_dispatch.epoch) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Dispatch allowed after loss of approving owner membership';
  END IF;
  UPDATE comind.cm_org_member SET role='owner' WHERE org_id=v_org AND actor_id=v_person;

  -- Wait for the fixture's real signed expiry; approved scope is immutable.
  PERFORM pg_sleep_until((SELECT approval_expires_at FROM comind.cm_paid_api_access_proposal
    WHERE proposal_id=v_proposal));
  IF comind.cm_ncap_claim_test_dispatch(v_dispatch.execution_id,v_dispatch.epoch) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Dispatch allowed after the exact proposal approval expired';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM comind.cm_ncap_test_claim c
    JOIN public.comind_cost_reservations r ON r.id=c.reservation_id
    WHERE c.execution_id=v_dispatch.execution_id AND c.state='admitted'
      AND c.dispatched_at IS NULL AND r.status='reserved'
  ) THEN
    RAISE EXCEPTION 'Denied dispatch changed claim state or released reserved exposure';
  END IF;
  RAISE NOTICE 'NCAP denied dispatch after owner loss or approval expiry and retained the reservation';

  SELECT proposal_id INTO STRICT v_proposal FROM public.ncap_ci_fixture WHERE name='delegate-memory';
  -- A day-long approval admits a short control only while its grant is valid.
  BEGIN
    UPDATE comind.cm_ncap_test_control SET expires_at=clock_timestamp()+interval '30 minutes'
      WHERE proposal_id=v_proposal;
    IF comind.cm_ncap_test_approver_is_eligible(v_proposal,v_delegate,
        (SELECT capability_id FROM comind.cm_foundry_capability WHERE capability_code='ncap.test.memory_pair'),
        'agents.sessions.create','root') IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'Control outlasted the delegated grant';
    END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    UPDATE comind.cm_ncap_test_proposal_approver
      SET granted_at=clock_timestamp()-interval '30 minutes', expires_at=clock_timestamp()-interval '1 second'
      WHERE proposal_id=v_proposal;
    IF comind.cm_ncap_test_approver_is_eligible(v_proposal,v_delegate,
        (SELECT capability_id FROM comind.cm_foundry_capability WHERE capability_code='ncap.test.memory_pair'),
        'agents.sessions.create','root') IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'Expired grant accepted';
    END IF;
    RAISE EXCEPTION USING ERRCODE='Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      'sha256:'||repeat('a',64),'responses.create','root','gpt-6-luna',
      0.50,1000,64,0,'synthetic-org','synthetic-project');
    RAISE EXCEPTION 'Memory grant allowed Responses API';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Exact current human Test cash approval is missing' THEN RAISE; END IF;
  END;
  SELECT * INTO STRICT v_dispatch FROM comind.cm_ncap_admit_test_request(v_proposal,
    'sha256:'||repeat('b6',32),'agents.sessions.create','root','gpt-6-luna',
    0.50,1000,64,2,'synthetic-org','synthetic-project');
  IF comind.cm_ncap_claim_test_dispatch(v_dispatch.execution_id,v_dispatch.epoch) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Memory Test dispatch was denied';
  END IF;
  SELECT proposal_id INTO STRICT v_proposal FROM public.ncap_ci_fixture WHERE name = 'delegate-approved';
  v_denied := false;
  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      'sha256:'||repeat('1',64),'responses.create','verifier','gpt-6-luna',
      0.000132,1000,64,0,'synthetic-org','synthetic-project');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Exact current human Test cash approval is missing' THEN RAISE; END IF;
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Delegated approval allowed a quality-gate request'; END IF;
  SELECT * INTO STRICT v_dispatch FROM comind.cm_ncap_admit_test_request(v_proposal,
    'sha256:'||repeat('2',64),'responses.create','root','gpt-6-luna',
    0.000132,1000,64,0,'synthetic-org','synthetic-project');
  IF comind.cm_ncap_claim_test_dispatch(v_dispatch.execution_id,v_dispatch.epoch) IS DISTINCT FROM true
    OR EXISTS (SELECT 1 FROM comind.cm_org_member WHERE org_id=v_org AND actor_id=v_delegate) THEN
    RAISE EXCEPTION 'Test proposal binding could not dispatch without organization membership';
  END IF;

  SELECT proposal_id INTO STRICT v_proposal FROM public.ncap_ci_fixture WHERE name = 'delegate-revoked';
  SELECT * INTO STRICT v_dispatch FROM comind.cm_ncap_admit_test_request(v_proposal,
    'sha256:'||repeat('3',64),'responses.create','root','gpt-6-luna',
    0.000132,1000,64,0,'synthetic-org','synthetic-project');
  UPDATE comind.cm_ncap_test_proposal_approver SET revoked_at=clock_timestamp() WHERE proposal_id=v_proposal;
  IF comind.cm_ncap_claim_test_dispatch(v_dispatch.execution_id,v_dispatch.epoch) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Test proposal binding dispatched after revocation';
  END IF;

  SELECT proposal_id INTO STRICT v_proposal FROM public.ncap_ci_fixture WHERE name = 'delegate-unbound';
  v_denied := false;
  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      'sha256:'||repeat('4',64),'responses.create','root','gpt-6-luna',
      0.000132,1000,64,0,'synthetic-org','synthetic-project');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'Exact current human Test cash approval is missing' THEN RAISE; END IF;
    v_denied := true;
  END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Test proposal binding crossed to another proposal'; END IF;

  SELECT proposal_id INTO STRICT v_proposal FROM public.ncap_ci_fixture WHERE name = 'member-change-race';
  PERFORM comind.cm_ncap_admit_test_request(v_proposal,
    'sha256:'||repeat('8',64),'responses.create','root','synthetic-model',
    1,100,100,0,'synthetic-org','synthetic-project');
END;
$$;
SQL
proposal_id="$(psql "${DATABASE_URL}" -X -Atc "SELECT proposal_id FROM public.ncap_ci_fixture WHERE name='race'")"
race_dir="$(mktemp -d)"
trap 'rm -rf "${race_dir}"' EXIT
reserve() {
  local suffix="$1"
  psql "${DATABASE_URL}" -X -Atq -v ON_ERROR_STOP=1 >"${race_dir}/${suffix}.out" 2>"${race_dir}/${suffix}.err" <<SQL
SELECT execution_id FROM comind.cm_ncap_admit_test_request(
  '${proposal_id}'::uuid,'sha256:'||repeat('${suffix}',64),
  'responses.create','root','synthetic-model',6,100,100,0,
  'synthetic-org','synthetic-project');
SQL
}
reserve d & pid_a=$!
reserve e & pid_b=$!
wait "${pid_a}" && status_a=0 || status_a=$?
wait "${pid_b}" && status_b=0 || status_b=$?
if [[ "$((status_a+status_b))" -ne 3 ]]; then
  echo "Expected one successful and one denied concurrent admission" >&2
  cat "${race_dir}"/*.err >&2
  exit 1
fi
node "${repository_root}/server/scripts/ncap-test-dispatch-race.mjs"
test "$(NCAP_TEST_SETTLEMENT_DATABASE_URL="${DATABASE_URL}" node \
  "${repository_root}/server/scripts/ncap-recover-test-settlements.mjs" --unconfirmed-dispatches "${proposal_id}" 1)" = '[]'
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/verify_20261130_003_ncap_test_dispatch_recovery.sql"
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE v_proposal uuid := (SELECT proposal_id FROM public.ncap_ci_fixture WHERE name='race');
        v_claim comind.cm_ncap_test_claim%ROWTYPE;
        v_epoch bigint;
        v_denied boolean;
BEGIN
  IF (SELECT count(*) FROM comind.cm_ncap_test_claim WHERE proposal_id=v_proposal) <> 1
    OR (SELECT e.reserved_cost FROM public.comind_workflow_cost_envelopes e
        JOIN comind.cm_budget_authority_binding b ON b.envelope_id=e.id
        JOIN comind.cm_ncap_test_control c ON c.binding_id=b.binding_id
        WHERE c.proposal_id=v_proposal) <> 6 THEN
    RAISE EXCEPTION 'Concurrent Test claims or held exposure inconsistent';
  END IF;
  SELECT * INTO v_claim FROM comind.cm_ncap_test_claim WHERE proposal_id=v_proposal;
  v_denied := false;
  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      v_claim.fingerprint,'responses.create','root','synthetic-model',
      6,100,100,0,'synthetic-org','synthetic-project');
  EXCEPTION WHEN OTHERS THEN v_denied:=true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'Duplicate dispatch admitted'; END IF;
  -- The controlled two-session race already dispatched exactly once.
  IF comind.cm_ncap_claim_test_dispatch(v_claim.execution_id,0) THEN
    RAISE EXCEPTION 'Duplicate dispatch claim admitted';
  END IF;
  IF NOT comind.cm_ncap_mark_test_uncertain(v_claim.execution_id) THEN
    RAISE EXCEPTION 'Uncertain exposure not retained';
  END IF;
  SELECT comind.cm_ncap_stop_test_scope(v_proposal,0,'paused') INTO v_epoch;
  IF v_epoch <> 1 OR comind.cm_ncap_claim_test_dispatch(v_claim.execution_id,0) THEN
    RAISE EXCEPTION 'Pause failed to fence dispatch';
  END IF;
  IF (SELECT reserved_cost FROM public.comind_workflow_cost_envelopes e
      JOIN comind.cm_budget_authority_binding b ON b.envelope_id=e.id
      JOIN comind.cm_ncap_test_control c ON c.binding_id=b.binding_id
      WHERE c.proposal_id=v_proposal) <> 6 THEN
    RAISE EXCEPTION 'Uncertain provider exposure released on pause';
  END IF;
  RAISE NOTICE 'NCAP isolated admission, duplicate, pause and uncertain exposure passed';
END;
$$;
SQL
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/verify_20261130_001_ncap_test_assistant_settlement.sql"
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 \
  -f "${repository_root}/db/migrations/verify_20261130_002_ncap_test_settlement_recovery.sql"

# Let the first worker disconnect before commit, then use a fresh process.
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM comind.cm_ncap_recover_test_settlements(
      (SELECT proposal_id FROM public.ncap_ci_fixture WHERE name = 'race'),1)
    WHERE receipt_id IS NOT NULL AND error_sqlstate IS NULL
  ) THEN
    RAISE EXCEPTION 'Interrupted worker did not reach the pre-commit settlement';
  END IF;
END;
$$;
SQL
worker=(node "${repository_root}/server/scripts/ncap-recover-test-settlements.mjs" "${proposal_id}" 1)
NCAP_TEST_SETTLEMENT_DATABASE_URL="${DATABASE_URL}" "${worker[@]}" >"${race_dir}/worker-a.json" & worker_a=$!
NCAP_TEST_SETTLEMENT_DATABASE_URL="${DATABASE_URL}" "${worker[@]}" >"${race_dir}/worker-b.json" & worker_b=$!
wait "${worker_a}"
wait "${worker_b}"
node --input-type=module - "${race_dir}/worker-a.json" "${race_dir}/worker-b.json" <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const rows = process.argv.slice(2).flatMap(path => JSON.parse(readFileSync(path, 'utf8')));
assert.equal(rows.length, 1);
assert.ok(rows[0].receipt_id);
assert.equal(rows[0].error_sqlstate, null);
JS
test "$(NCAP_TEST_SETTLEMENT_DATABASE_URL="${DATABASE_URL}" "${worker[@]}")" = '[]'
psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE
  v_claim comind.cm_ncap_test_claim%ROWTYPE;
BEGIN
  SELECT c.* INTO STRICT v_claim FROM comind.cm_ncap_test_claim c
    JOIN public.ncap_ci_fixture f ON f.proposal_id = c.proposal_id WHERE f.name = 'race';
  IF v_claim.state <> 'reconciled'
    OR (SELECT count(*) FROM comind.cm_api_cost_receipt WHERE execution_id = v_claim.execution_id) <> 1
    OR (SELECT count(*) FROM public.comind_usage_events WHERE reservation_id = v_claim.reservation_id) <> 1
    OR NOT EXISTS (SELECT 1 FROM comind.cm_ncap_test_settlement_intent
      WHERE execution_id = v_claim.execution_id AND settled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Replacement worker did not settle once after disconnect';
  END IF;
  RAISE NOTICE 'NCAP competing recovery workers committed one durable receipt after interruption';
END;
$$;
SQL
node "${repository_root}/server/scripts/ncap-test-hosted-http.mjs"
NCAP_TEST_REVISION="${GITHUB_SHA:-$(git -C "${repository_root}" rev-parse HEAD)}" node "${repository_root}/server/scripts/ncap-test-bootstrap.mjs"

psql "${DATABASE_URL}" -X -q -v ON_ERROR_STOP=1 -v test_sha="${GITHUB_SHA:-$(git -C "${repository_root}" rev-parse HEAD)}" <<'SQL'
SELECT set_config('ncap.fixture_revision', :'test_sha', false);
DO $$
DECLARE
  v_proposal uuid := (SELECT proposal_id FROM public.ncap_ci_fixture WHERE name='delegate-native');
  v_revision text := current_setting('ncap.fixture_revision');
  v_binding uuid;
  v_conversation uuid;
  v_envelope bigint;
  v_original_expiry timestamptz;
  v_dispatch record;
  v_result record;
  v_message uuid;
  v_fingerprint text;
  v_input text;
  v_turn integer;
BEGIN
  SELECT b.binding_id,b.conversation_id,b.envelope_id,t.expires_at
    INTO STRICT v_binding,v_conversation,v_envelope,v_original_expiry
    FROM comind.cm_ncap_test_control t JOIN comind.cm_budget_authority_binding b USING (binding_id)
    WHERE t.proposal_id=v_proposal;

  BEGIN
    PERFORM comind.cm_ncap_admit_test_request(v_proposal,
      'sha256:'||repeat('cd',32),'responses.create','root','gpt-6-luna',
      0.01,100,64,0,'synthetic-org','synthetic-project');
    RAISE EXCEPTION 'An ordinary operation borrowed the native proposal';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Exact current human Test cash approval is missing' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM comind.cm_ncap_test_claim WHERE proposal_id=v_proposal)
    OR EXISTS (SELECT 1 FROM public.comind_cost_reservations WHERE envelope_id=v_envelope) THEN
    RAISE EXCEPTION 'Wrong operation left a native execution or funding hold';
  END IF;

  FOR v_turn IN 1..2 LOOP
    v_input := CASE WHEN v_turn=1 THEN 'Reply with the word READY.' ELSE 'Repeat your previous answer.' END;
    INSERT INTO comind.cm_message(conv_id,role,content,created_at)
      VALUES(v_conversation,'user',v_input,clock_timestamp());
    IF NOT EXISTS (SELECT 1 FROM comind.cm_ncap_read_native_test_binding(
      v_proposal,v_binding,v_conversation,'synthetic-org','synthetic-project',v_revision,repeat('0',64))
      WHERE approved_input=v_input AND jsonb_array_length(history)=2*v_turn-1) THEN
      RAISE EXCEPTION 'Native binding failed canonical prefix readback';
    END IF;
    IF v_turn=1 AND NOT comind.cm_ncap_renew_native_test_window(
        v_proposal,v_binding,v_conversation,'synthetic-org','synthetic-project',v_revision,repeat('0',64)) THEN
      RAISE EXCEPTION 'Native execution window did not renew';
    END IF;

    v_fingerprint := 'sha256:'||repeat(CASE WHEN v_turn=1 THEN 'c6' ELSE 'c7' END,32);
    SELECT * INTO STRICT v_dispatch FROM comind.cm_ncap_admit_test_request(v_proposal,
      v_fingerprint,'responses.create.conversation','root','gpt-6-luna',
      0.01,100,64,0,'synthetic-org','synthetic-project');
    IF NOT comind.cm_ncap_claim_test_dispatch(v_dispatch.execution_id,v_dispatch.epoch) THEN
      RAISE EXCEPTION 'Native reserved turn did not reach its dispatch fence';
    END IF;
    IF comind.cm_ncap_claim_test_dispatch(v_dispatch.execution_id,v_dispatch.epoch) THEN
      RAISE EXCEPTION 'Native execution dispatched twice';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.comind_cost_reservations
      WHERE id=v_dispatch.reservation_id AND status='reserved') THEN
      RAISE EXCEPTION 'Native dispatch had no atomic funding reservation';
    END IF;

    INSERT INTO comind.cm_message(conv_id,role,content,meta,created_at)
      VALUES(v_conversation,'assistant','READY',jsonb_build_object(
        'provider','openai','model','gpt-6-luna','status','succeeded',
        'response_id','resp-synthetic-native-ci-'||v_turn,'request_fingerprint',v_fingerprint,
        'usage',jsonb_build_object('input_tokens',100,'output_tokens',1,'total_tokens',101),
        'cost',jsonb_build_object('estimated_cost_usd',0.001,'currency','USD',
          'rate_card_version','synthetic-ncap-fixture','pricing_source','synthetic_ncap_ci')),
        clock_timestamp())
      RETURNING msg_id INTO v_message;
    PERFORM comind.cm_ncap_enqueue_test_settlement(v_conversation,v_message,ARRAY[v_dispatch.execution_id]);
    SELECT * INTO STRICT v_result FROM comind.cm_ncap_recover_test_settlements(v_proposal,1);
    IF v_result.receipt_id IS NULL OR v_result.error_sqlstate IS NOT NULL
      OR EXISTS (SELECT 1 FROM comind.cm_ncap_recover_test_settlements(v_proposal,1)) THEN
      RAISE EXCEPTION 'Native settlement failed or replayed';
    END IF;
  END LOOP;

  IF (SELECT expires_at FROM comind.cm_ncap_test_control WHERE proposal_id=v_proposal)<=v_original_expiry
    OR (SELECT count(*) FROM comind.cm_ncap_test_claim WHERE proposal_id=v_proposal AND state='reconciled')<>2
    OR (SELECT count(*) FROM comind.cm_message WHERE conv_id=v_conversation)<>4
    OR (SELECT actual_cost FROM public.comind_workflow_cost_envelopes WHERE id=v_envelope)<>0.002 THEN
    RAISE EXCEPTION 'Native test lease, canonical transcript or total settlement differs';
  END IF;
  RAISE NOTICE 'NCAP native PostgreSQL 17: two canonical turns, two atomic reservations and dispatch claims, two exactly-once settlement receipts';
END;
$$;
SQL
