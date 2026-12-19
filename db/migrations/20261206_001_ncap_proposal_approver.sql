-- Permit an independently verified person to approve one named Test canary.
-- Existing Foundry decisions still carry approval. This row limits eligibility.
BEGIN;

CREATE TABLE IF NOT EXISTS comind.cm_ncap_test_proposal_approver (
  proposal_id uuid PRIMARY KEY REFERENCES comind.cm_paid_api_access_proposal(proposal_id) ON DELETE RESTRICT,
  approver_actor_id uuid NOT NULL REFERENCES comind.cm_actor(actor_id) ON DELETE RESTRICT,
  authority_ref text NOT NULL CHECK (length(btrim(authority_ref)) > 0),
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > granted_at AND expires_at <= granted_at + interval '1 hour'),
  CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);

ALTER TABLE comind.cm_ncap_test_proposal_approver ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE comind.cm_ncap_test_proposal_approver
  FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO comind.cm_foundry_capability
  (capability_code, description, action, target_kind, max_authority, risk_class, cost_bearing, adapter)
VALUES ('ncap.test.one_response', 'Approve one isolated NCAP Test response', 'admit',
  'paid_api_proposal', 'C2', 'moderate', true, 'ncap.test')
ON CONFLICT (capability_code) DO NOTHING;

CREATE OR REPLACE FUNCTION comind.cm_ncap_test_approver_is_eligible(
  p_proposal_id uuid, p_actor_id uuid, p_capability_id uuid, p_operation text, p_role text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_grant_expires_at timestamptz;
BEGIN
  -- Preserve existing owners and serialize an eligibility read with role changes.
  PERFORM 1
  FROM comind.cm_paid_api_access_proposal p
  JOIN comind.cm_project j ON j.project_id = p.project_id
  JOIN comind.cm_actor a ON a.org_id = j.org_id
  JOIN comind.cm_org_member m ON m.actor_id = a.actor_id AND m.org_id = j.org_id
  WHERE p.proposal_id = p_proposal_id AND a.actor_id = p_actor_id
    AND a.kind = 'person' AND m.role = 'owner'
  FOR SHARE OF m;
  IF FOUND THEN RETURN true; END IF;

  SELECT g.expires_at INTO v_grant_expires_at
  FROM comind.cm_ncap_test_proposal_approver g
  JOIN comind.cm_paid_api_access_proposal p ON p.proposal_id = g.proposal_id
  JOIN comind.cm_ncap_test_control s ON s.proposal_id = p.proposal_id
  JOIN comind.cm_project j ON j.project_id = p.project_id
  JOIN comind.cm_actor a ON a.actor_id = g.approver_actor_id AND a.org_id = j.org_id
  JOIN comind.cm_foundry_capability c ON c.capability_id = p_capability_id
  JOIN comind.cm_foundry_authorization_request r ON r.authorization_request_id = p.authorization_request_id
  JOIN comind.cm_budget_authority_binding b ON b.binding_id = s.binding_id AND b.project_id = j.project_id
  JOIN public.comind_workflow_cost_envelopes e ON e.id = b.envelope_id
  WHERE g.proposal_id = p_proposal_id AND g.approver_actor_id = p_actor_id
    AND a.kind = 'person' AND g.revoked_at IS NULL AND g.granted_at <= clock_timestamp()
    AND upper(j.project_code::text) = 'CINT' AND e.environment = 'test'
    AND b.execution_kind = 'conversation' AND b.conversation_id IS NOT NULL
    AND p_operation = 'responses.create' AND p_role = 'root'
    AND c.capability_code = 'ncap.test.one_response' AND c.action = 'admit'
    AND c.target_kind = 'paid_api_proposal' AND c.max_authority = 'C2' AND c.cost_bearing
    AND r.authority_level = 'C2' AND r.capability_id = c.capability_id
    AND s.scope_kind = 'single' AND s.funding_kind = 'cash' AND s.max_parallel = 1
    AND p.currency = 'USD' AND e.currency = p.currency
    AND p.max_spend <= 0.01 AND s.max_request_usd <= p.max_spend
    AND e.hard_limit_amount <= p.max_spend
    AND p.max_requests = 1 AND p.max_tool_calls = 0 AND p.max_retries = 0
    AND p.model_or_service = 'gpt-6-luna'
    AND p.max_input_tokens BETWEEN 1 AND 1000
    AND p.max_output_tokens BETWEEN 1 AND 64
    AND p.max_total_tokens BETWEEN 2 AND 1064
    AND s.expires_at <= g.expires_at AND p.approval_expires_at <= g.expires_at
  FOR SHARE OF g;
  RETURN FOUND AND v_grant_expires_at > clock_timestamp();
END;
$$;

REVOKE ALL ON FUNCTION comind.cm_ncap_test_approver_is_eligible(uuid,uuid,uuid,text,text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION comind.cm_ncap_admit_test_request(
  p_proposal_id uuid, p_fingerprint text, p_operation text, p_role text,
  p_model text, p_quote_usd numeric, p_input_tokens bigint,
  p_max_output_tokens bigint, p_tool_calls integer,
  p_api_organization_id text, p_api_project_id text
) RETURNS TABLE (execution_id uuid, reservation_id bigint, epoch bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_control comind.cm_ncap_test_control%ROWTYPE;
  v_proposal comind.cm_paid_api_access_proposal%ROWTYPE;
  v_binding comind.cm_budget_authority_binding%ROWTYPE;
  v_request comind.cm_foundry_authorization_request%ROWTYPE;
  v_decision comind.cm_foundry_authorization_decision%ROWTYPE;
  v_person boolean;
  v_count integer;
  v_parallel integer;
  v_res record;
  v_admission record;
  v_now timestamptz;
BEGIN
  IF p_fingerprint IS NULL OR p_fingerprint !~ '^sha256:[0-9a-f]{64}$'
    OR p_quote_usd IS NULL OR p_quote_usd <= 0
    OR p_operation IS NULL OR btrim(p_operation) = ''
    OR p_role IS NULL OR p_role NOT IN ('root','draft','verifier','repair') THEN
    RAISE EXCEPTION 'Invalid bounded Test execution envelope';
  END IF;
  SELECT * INTO v_control FROM comind.cm_ncap_test_control
   WHERE cm_ncap_test_control.proposal_id = p_proposal_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Test transaction control is unbound'; END IF;
  v_now := clock_timestamp();
  IF v_control.state <> 'active' OR v_now < v_control.starts_at OR v_now >= v_control.expires_at THEN
    RAISE EXCEPTION 'Test transaction scope is paused, revoked, or outside its interval';
  END IF;
  -- A grant-only stop has not been proved. Cash authority is a separate
  -- human decision, not inferred from an existing purchased balance.
  IF v_control.funding_kind <> 'cash' THEN
    RAISE EXCEPTION 'Grant-backed execution lacks verified provider fallback isolation';
  END IF;
  IF p_api_organization_id IS DISTINCT FROM v_control.api_organization_id
    OR p_api_project_id IS DISTINCT FROM v_control.api_project_id THEN
    RAISE EXCEPTION 'Test provider organization or project identity mismatch';
  END IF;
  IF p_quote_usd > v_control.max_request_usd THEN
    RAISE EXCEPTION 'Request quote exceeds approved per-request cap';
  END IF;
  SELECT * INTO v_proposal FROM comind.cm_paid_api_access_proposal
    WHERE proposal_id = p_proposal_id FOR UPDATE;
  SELECT * INTO v_binding FROM comind.cm_budget_authority_binding
    WHERE binding_id = v_control.binding_id;
  SELECT * INTO v_decision FROM comind.cm_foundry_authorization_decision
    WHERE authorization_decision_id = v_control.authorization_decision_id;
  SELECT * INTO v_request FROM comind.cm_foundry_authorization_request
    WHERE authorization_request_id = v_decision.authorization_request_id;
  v_person := comind.cm_ncap_test_approver_is_eligible(
    p_proposal_id, v_decision.decided_by_actor_id, v_request.capability_id, p_operation, p_role);
  v_now := clock_timestamp();
  IF v_now >= v_control.expires_at THEN
    RAISE EXCEPTION 'Test transaction scope expired while checking the approver';
  END IF;
  IF v_proposal.proposal_status <> 'approved'
    OR v_proposal.authorization_decision_id IS DISTINCT FROM v_control.authorization_decision_id
    OR v_proposal.authorization_request_id IS DISTINCT FROM v_request.authorization_request_id
    OR v_binding.project_id IS DISTINCT FROM v_proposal.project_id
    OR v_request.project_id IS DISTINCT FROM v_proposal.project_id
    OR v_request.target_kind <> 'paid_api_proposal'
    OR v_request.target_ref IS DISTINCT FROM p_proposal_id::text
    OR v_request.environment <> 'isolated'
    OR v_request.status NOT IN ('pending','approved')
    OR v_request.expires_at IS NULL OR v_request.expires_at <= v_now
    OR v_decision.decision <> 'approved'
    OR v_decision.effective_until IS NULL OR v_decision.effective_until <= v_now
    OR v_proposal.approval_expires_at IS NULL OR v_proposal.approval_expires_at <= v_now
    OR v_person IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Exact current human Test cash approval is missing';
  END IF;
  IF v_proposal.max_requests < 1
    OR (v_control.scope_kind = 'single' AND v_proposal.max_requests <> 1)
    OR p_quote_usd > v_proposal.max_spend
    OR p_model IS DISTINCT FROM v_proposal.model_or_service
    OR v_proposal.max_retries <> 0 THEN
    RAISE EXCEPTION 'Test request conflicts with approved proposal bounds';
  END IF;
  -- Duplicate fingerprints are never dispatchable, even if the prior attempt
  -- has failed or its reservation is stale.
  IF EXISTS (SELECT 1 FROM comind.cm_ncap_test_claim WHERE fingerprint = p_fingerprint)
    OR EXISTS (SELECT 1 FROM comind.cm_paid_api_execution
      WHERE provider_execution_fingerprint = p_fingerprint) THEN
    RAISE EXCEPTION 'Duplicate provider execution requires reconciliation';
  END IF;
  SELECT count(*)::integer, count(*) FILTER
    (WHERE state IN ('admitted','dispatching','uncertain'))::integer
   INTO v_count, v_parallel FROM comind.cm_ncap_test_claim
   WHERE proposal_id = p_proposal_id;
  IF v_count >= v_proposal.max_requests OR v_parallel >= v_control.max_parallel THEN
    RAISE EXCEPTION 'Test request or parallelism limit exhausted';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.comind_workflow_cost_envelopes e
     WHERE e.id = v_binding.envelope_id
       AND e.environment = 'test'
       AND e.currency = v_proposal.currency
       AND e.hard_limit_amount <= v_proposal.max_spend
       AND e.actual_cost + e.reserved_cost + p_quote_usd <= e.hard_limit_amount
       AND e.status IN ('authorized','running')
  ) THEN
    RAISE EXCEPTION 'Shared Test FinOps envelope has insufficient authority';
  END IF;
  SELECT * INTO v_res FROM comind.cm_reserve_paid_provider_execution(
    v_control.binding_id,'openai',p_operation,p_role,
    'provider-execution:' || p_fingerprint,p_quote_usd,
    least(v_control.expires_at,v_now + interval '15 minutes'));
  IF v_res.approved IS DISTINCT FROM true OR v_res.idempotent IS DISTINCT FROM false
    OR v_res.reservation_id IS NULL THEN
    RAISE EXCEPTION 'FinOps Test reservation denied or duplicate';
  END IF;
  SELECT * INTO v_admission FROM comind.cm_admit_paid_api_execution(
    p_proposal_id,v_control.binding_id,v_res.reservation_id,
    'openai',p_model,p_fingerprint,v_count+1,
    p_input_tokens,p_max_output_tokens,0,p_tool_calls,NULL,NULL);
  IF v_admission.idempotent IS DISTINCT FROM false
    OR v_admission.execution_status <> 'running' THEN
    RAISE EXCEPTION 'Paid API Test execution was not newly admitted';
  END IF;
  INSERT INTO comind.cm_ncap_test_claim
    (execution_id,proposal_id,reservation_id,fingerprint,epoch)
  VALUES (v_admission.execution_id,p_proposal_id,v_res.reservation_id,
    p_fingerprint,v_control.epoch);
  RETURN QUERY SELECT v_admission.execution_id,v_res.reservation_id,v_control.epoch;
END;
$$;

CREATE OR REPLACE FUNCTION comind.cm_ncap_claim_test_dispatch(
  p_execution_id uuid, p_expected_epoch bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_claim comind.cm_ncap_test_claim%ROWTYPE;
        v_control comind.cm_ncap_test_control%ROWTYPE;
        v_authority_expires_at timestamptz;
        v_now timestamptz;
        v_approver uuid;
        v_capability uuid;
        v_operation text;
        v_role text;
BEGIN
  SELECT * INTO v_claim FROM comind.cm_ncap_test_claim
    WHERE execution_id = p_execution_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unrecognized Test claim'; END IF;
  SELECT * INTO v_control FROM comind.cm_ncap_test_control
    WHERE proposal_id = v_claim.proposal_id FOR UPDATE;
  -- Lock order remains scope then claim, matching admission and stop.
  SELECT * INTO v_claim FROM comind.cm_ncap_test_claim
    WHERE execution_id = p_execution_id FOR UPDATE;
  IF v_control.state <> 'active' OR v_control.epoch IS DISTINCT FROM p_expected_epoch
    OR v_claim.epoch <> v_control.epoch OR v_claim.state <> 'admitted'
    OR v_control.funding_kind <> 'cash' THEN
    RETURN false;
  END IF;

  -- Hold mutable authority rows through claim commit. Changes committed
  -- before the claim must be visible before the provider call is permitted.
  SELECT least(p.approval_expires_at, r.expires_at, d.effective_until),
           d.decided_by_actor_id, r.capability_id, ar.operation_name, ar.execution_role
    INTO v_authority_expires_at, v_approver, v_capability, v_operation, v_role
    FROM comind.cm_paid_api_access_proposal p
    JOIN comind.cm_foundry_authorization_decision d
      ON d.authorization_decision_id = p.authorization_decision_id
    JOIN comind.cm_foundry_authorization_request r
      ON r.authorization_request_id = d.authorization_request_id
      AND r.authorization_request_id = p.authorization_request_id
    JOIN comind.cm_project j ON j.project_id = p.project_id
    JOIN comind.cm_actor a ON a.actor_id = d.decided_by_actor_id AND a.org_id = j.org_id
    JOIN comind.cm_budget_authority_binding b
      ON b.binding_id = v_control.binding_id AND b.project_id = j.project_id
    JOIN comind.cm_budget_authority_reservation ar
      ON ar.reservation_id = v_claim.reservation_id AND ar.binding_id = b.binding_id
    WHERE p.proposal_id = v_claim.proposal_id
      AND d.authorization_decision_id = v_control.authorization_decision_id
      AND p.proposal_status = 'approved' AND d.decision = 'approved'
      AND r.project_id = p.project_id AND r.environment = 'isolated'
      AND r.target_kind = 'paid_api_proposal' AND r.target_ref = p.proposal_id::text
      AND r.status IN ('pending','approved') AND a.kind = 'person'
      AND p.approval_expires_at IS NOT NULL AND r.expires_at IS NOT NULL
      AND d.effective_until IS NOT NULL
    FOR SHARE OF p, r, j, a, b;
  IF NOT FOUND OR NOT comind.cm_ncap_test_approver_is_eligible(
    v_claim.proposal_id, v_approver, v_capability, v_operation, v_role) THEN
    RETURN false;
  END IF;

  v_now := clock_timestamp();
  IF v_now < v_control.starts_at OR v_now >= v_control.expires_at
    OR v_now >= v_authority_expires_at
    OR NOT EXISTS (SELECT 1 FROM public.comind_cost_reservations
      WHERE id = v_claim.reservation_id AND status = 'reserved'
        AND expires_at > v_now) THEN
    RETURN false;
  END IF;
  UPDATE comind.cm_ncap_test_claim SET state='dispatching',
    dispatched_at=clock_timestamp() WHERE execution_id=p_execution_id;
  RETURN true;
END;
$$;
COMMIT;
