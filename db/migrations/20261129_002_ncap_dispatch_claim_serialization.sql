-- Re-read the claim after acquiring the common scope lock. Two concurrent
-- callers must not dispatch from copies of the same pre-lock admitted row.
BEGIN;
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
  -- Lock order remains scope then claim, matching admission and stop.
  SELECT * INTO v_claim FROM comind.cm_ncap_test_claim
    WHERE execution_id = p_execution_id FOR UPDATE;
  IF v_control.state <> 'active' OR v_control.epoch IS DISTINCT FROM p_expected_epoch
    OR v_claim.epoch <> v_control.epoch
    OR clock_timestamp() < v_control.starts_at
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
REVOKE ALL ON FUNCTION comind.cm_ncap_claim_test_dispatch(uuid,bigint)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_claim_test_dispatch(uuid,bigint)
 TO service_role;
COMMIT;
