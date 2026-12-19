-- NCAP-001 Test-only admission state. The Foundry decision and CINT paid API
-- proposal remain the approval source; FinOps remains the cost authority.
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('comind.cm_admit_paid_api_execution(uuid,uuid,bigint,text,text,text,integer,bigint,bigint,integer,integer,uuid,bigint)') IS NULL
     OR to_regprocedure('comind.cm_reserve_paid_provider_execution(uuid,text,text,text,text,numeric,timestamp with time zone)') IS NULL THEN
    RAISE EXCEPTION 'NCAP admission requires the accepted CINT runtime and FinOps adapter';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS comind.cm_ncap_test_control (
  proposal_id uuid PRIMARY KEY REFERENCES comind.cm_paid_api_access_proposal(proposal_id) ON DELETE RESTRICT,
  binding_id uuid NOT NULL REFERENCES comind.cm_budget_authority_binding(binding_id) ON DELETE RESTRICT,
  authorization_decision_id uuid NOT NULL REFERENCES comind.cm_foundry_authorization_decision(authorization_decision_id) ON DELETE RESTRICT,
  scope_kind text NOT NULL CHECK (scope_kind IN ('single','group','session')),
  funding_kind text NOT NULL CHECK (funding_kind IN ('cash','grant')),
  api_organization_id text NOT NULL CHECK (length(btrim(api_organization_id)) > 0),
  api_project_id text NOT NULL CHECK (length(btrim(api_project_id)) > 0),
  max_request_usd numeric(18,8) NOT NULL CHECK (max_request_usd > 0),
  max_parallel integer NOT NULL CHECK (max_parallel > 0),
  starts_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','paused','revoked')),
  epoch bigint NOT NULL DEFAULT 0 CHECK (epoch >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (expires_at > starts_at)
);
COMMENT ON TABLE comind.cm_ncap_test_control IS
  'Test-only mutable admission projection for existing human decision, CINT proposal, and FinOps binding. No separate approval authority.';

CREATE TABLE IF NOT EXISTS comind.cm_ncap_test_claim (
  execution_id uuid PRIMARY KEY REFERENCES comind.cm_paid_api_execution(execution_id) ON DELETE RESTRICT,
  proposal_id uuid NOT NULL REFERENCES comind.cm_ncap_test_control(proposal_id) ON DELETE RESTRICT,
  reservation_id bigint NOT NULL UNIQUE REFERENCES public.comind_cost_reservations(id) ON DELETE RESTRICT,
  fingerprint text NOT NULL UNIQUE,
  epoch bigint NOT NULL,
  state text NOT NULL DEFAULT 'admitted' CHECK (state IN ('admitted','dispatching','uncertain','reconciled')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  dispatched_at timestamptz
);
CREATE INDEX IF NOT EXISTS cm_ncap_test_claim_proposal_state_idx
  ON comind.cm_ncap_test_claim(proposal_id,state);
ALTER TABLE comind.cm_ncap_test_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE comind.cm_ncap_test_claim ENABLE ROW LEVEL SECURITY;

-- No Test admission row can exceed the exact human-approved proposal.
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
  SELECT a.kind = 'person' AND m.role = 'owner' INTO v_person
    FROM comind.cm_actor a JOIN comind.cm_org_member m
      ON m.actor_id=a.actor_id AND m.org_id=a.org_id
    JOIN comind.cm_project p ON p.org_id=m.org_id
    WHERE a.actor_id = v_decision.decided_by_actor_id
      AND p.project_id=v_proposal.project_id;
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

-- Dispatch fencing and pause serialize on the same control row.
CREATE OR REPLACE FUNCTION comind.cm_ncap_claim_test_dispatch(
  p_execution_id uuid, p_expected_epoch bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_claim comind.cm_ncap_test_claim%ROWTYPE;
        v_control comind.cm_ncap_test_control%ROWTYPE;
BEGIN
  SELECT * INTO v_claim FROM comind.cm_ncap_test_claim
    WHERE execution_id = p_execution_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unrecognized Test claim'; END IF;
  SELECT * INTO v_control FROM comind.cm_ncap_test_control
    WHERE proposal_id = v_claim.proposal_id FOR UPDATE;
  IF v_control.state <> 'active' OR v_control.epoch <> p_expected_epoch
    OR v_claim.epoch <> v_control.epoch
    OR clock_timestamp() >= v_control.expires_at
    OR v_claim.state <> 'admitted'
    OR NOT EXISTS (SELECT 1 FROM public.comind_cost_reservations
      WHERE id = v_claim.reservation_id AND status = 'reserved'
        AND expires_at > clock_timestamp()) THEN
    RETURN false;
  END IF;
  UPDATE comind.cm_ncap_test_claim SET state='dispatching',
    dispatched_at=clock_timestamp() WHERE execution_id=p_execution_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION comind.cm_ncap_stop_test_scope(
  p_proposal_id uuid,p_expected_epoch bigint,p_action text
) RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_control comind.cm_ncap_test_control%ROWTYPE;
BEGIN
  IF p_action NOT IN ('paused','revoked') THEN RAISE EXCEPTION 'Invalid stop action'; END IF;
  SELECT * INTO v_control FROM comind.cm_ncap_test_control
    WHERE proposal_id=p_proposal_id FOR UPDATE;
  IF NOT FOUND OR v_control.epoch <> p_expected_epoch
    OR v_control.state <> 'active' THEN
    RAISE EXCEPTION 'Stale or inactive scope stop';
  END IF;
  UPDATE comind.cm_ncap_test_control SET state=p_action,epoch=epoch+1
    WHERE proposal_id=p_proposal_id RETURNING epoch INTO v_control.epoch;
  RETURN v_control.epoch;
END;
$$;

-- A provider timeout retains its reserved exposure. Only the existing
-- authoritative paid-execution reconciliation can clear the active claim.
CREATE OR REPLACE FUNCTION comind.cm_ncap_mark_test_uncertain(
  p_execution_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE comind.cm_ncap_test_claim SET state='uncertain'
    WHERE execution_id=p_execution_id AND state='dispatching';
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION comind.cm_ncap_readback_test_reconciliation(
  p_execution_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE comind.cm_ncap_test_claim c SET state='reconciled'
    WHERE c.execution_id=p_execution_id
      AND c.state IN ('dispatching','uncertain')
      AND EXISTS (SELECT 1 FROM comind.cm_paid_api_execution e
        WHERE e.execution_id=c.execution_id AND e.execution_status='reconciled');
  RETURN FOUND;
END;
$$;

-- Only the trusted service boundary can execute functions. The table is
-- projection state, not a new user approval endpoint or authority source.
REVOKE ALL ON TABLE comind.cm_ncap_test_control,comind.cm_ncap_test_claim
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION comind.cm_ncap_admit_test_request(
  uuid,text,text,text,text,numeric,bigint,bigint,integer,text,text
) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION comind.cm_ncap_claim_test_dispatch(uuid,bigint)
 FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION comind.cm_ncap_stop_test_scope(uuid,bigint,text)
 FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION comind.cm_ncap_mark_test_uncertain(uuid)
 FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION comind.cm_ncap_readback_test_reconciliation(uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_admit_test_request(
  uuid,text,text,text,text,numeric,bigint,bigint,integer,text,text
) TO service_role;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_claim_test_dispatch(uuid,bigint)
 TO service_role;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_stop_test_scope(uuid,bigint,text)
 TO service_role;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_mark_test_uncertain(uuid)
 TO service_role;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_readback_test_reconciliation(uuid)
 TO service_role;
COMMIT;
