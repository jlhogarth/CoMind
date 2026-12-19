-- Revalidate current human approval under the NCAP Test dispatch fence.
BEGIN;
CREATE OR REPLACE FUNCTION comind.cm_ncap_claim_test_dispatch(
  p_execution_id uuid, p_expected_epoch bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_claim comind.cm_ncap_test_claim%ROWTYPE;
        v_control comind.cm_ncap_test_control%ROWTYPE;
        v_authority_expires_at timestamptz;
        v_now timestamptz;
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
  SELECT least(p.approval_expires_at, r.expires_at, d.effective_until)
    INTO v_authority_expires_at
    FROM comind.cm_paid_api_access_proposal p
    JOIN comind.cm_foundry_authorization_decision d
      ON d.authorization_decision_id = p.authorization_decision_id
    JOIN comind.cm_foundry_authorization_request r
      ON r.authorization_request_id = d.authorization_request_id
      AND r.authorization_request_id = p.authorization_request_id
    JOIN comind.cm_project j ON j.project_id = p.project_id
    JOIN comind.cm_actor a ON a.actor_id = d.decided_by_actor_id AND a.org_id = j.org_id
    JOIN comind.cm_org_member m ON m.actor_id = a.actor_id AND m.org_id = j.org_id
    JOIN comind.cm_budget_authority_binding b
      ON b.binding_id = v_control.binding_id AND b.project_id = j.project_id
    WHERE p.proposal_id = v_claim.proposal_id
      AND d.authorization_decision_id = v_control.authorization_decision_id
      AND p.proposal_status = 'approved' AND d.decision = 'approved'
      AND r.project_id = p.project_id AND r.environment = 'isolated'
      AND r.target_kind = 'paid_api_proposal' AND r.target_ref = p.proposal_id::text
      AND r.status IN ('pending','approved') AND a.kind = 'person' AND m.role = 'owner'
      AND p.approval_expires_at IS NOT NULL AND r.expires_at IS NOT NULL
      AND d.effective_until IS NOT NULL
    FOR SHARE OF p, r, j, a, m, b;
  IF NOT FOUND THEN RETURN false; END IF;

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
REVOKE ALL ON FUNCTION comind.cm_ncap_claim_test_dispatch(uuid,bigint)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_claim_test_dispatch(uuid,bigint)
 TO service_role;
COMMIT;
