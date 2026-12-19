BEGIN;

ALTER TABLE comind.cm_ncap_test_claim ADD COLUMN IF NOT EXISTS dispatch_recovered_at timestamptz;

-- An elapsed reservation is no evidence of the provider outcome. Record the
-- missing result on the original claim without creating a charge, freeing its
-- hold, or redispatching. The assistant may still publish verified late output.
CREATE OR REPLACE FUNCTION comind.cm_ncap_recover_unconfirmed_test_dispatches(
  p_proposal_id uuid,p_limit integer
) RETURNS TABLE (
  execution_id uuid,reservation_id bigint,reservation_expires_at timestamptz,recorded_at timestamptz
) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_observed_at timestamptz := clock_timestamp();
BEGIN
  IF p_proposal_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'Test dispatch recovery requires a proposal and a limit between one and ten';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT c.execution_id,r.expires_at FROM comind.cm_ncap_test_claim c
    JOIN comind.cm_paid_api_execution p ON p.execution_id = c.execution_id
    JOIN public.comind_cost_reservations r ON r.id = c.reservation_id
    JOIN public.comind_workflow_cost_envelopes e ON e.id = r.envelope_id
    WHERE c.proposal_id = p_proposal_id AND c.state = 'dispatching'
      AND c.dispatched_at IS NOT NULL AND p.execution_status = 'running'
      AND e.environment = 'test' AND r.status IN ('reserved','stale','unknown_cost')
      AND r.expires_at <= v_observed_at AND NOT EXISTS (
        SELECT 1 FROM comind.cm_ncap_test_settlement_intent i WHERE i.execution_id = c.execution_id
      )
    ORDER BY r.expires_at,c.execution_id LIMIT p_limit
    FOR UPDATE OF c SKIP LOCKED
  )
  UPDATE comind.cm_ncap_test_claim c
  SET state = 'uncertain',dispatch_recovered_at = v_observed_at
  FROM due WHERE c.execution_id = due.execution_id
  RETURNING c.execution_id,c.reservation_id,due.expires_at,c.dispatch_recovered_at;
END;
$$;

-- A stream failure can report after the recovery worker, or after another
-- worker reconciles the same claim. Treat that report as already handled.
CREATE OR REPLACE FUNCTION comind.cm_ncap_mark_test_uncertain(p_execution_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE comind.cm_ncap_test_claim SET state = 'uncertain'
  WHERE execution_id = p_execution_id AND state = 'dispatching';
  IF FOUND THEN RETURN true; END IF;
  RETURN EXISTS (
    SELECT 1 FROM comind.cm_ncap_test_claim
    WHERE execution_id = p_execution_id AND state IN ('uncertain','reconciled')
  );
END;
$$;

REVOKE ALL ON FUNCTION comind.cm_ncap_recover_unconfirmed_test_dispatches(uuid,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_recover_unconfirmed_test_dispatches(uuid,integer)
  TO service_role;

COMMIT;
