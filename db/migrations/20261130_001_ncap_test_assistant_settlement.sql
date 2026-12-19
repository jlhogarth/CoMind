BEGIN;

-- The trusted Test runtime passes a persisted message ID. Derive the role,
-- reservation and execution identity from authoritative rows, never from the caller.
CREATE OR REPLACE FUNCTION comind.cm_ncap_settle_test_assistant_execution(
  p_execution_id uuid,
  p_message_id uuid
) RETURNS TABLE (usage_event_id bigint, receipt_id uuid, idempotent boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_claim comind.cm_ncap_test_claim%ROWTYPE;
  v_execution comind.cm_paid_api_execution%ROWTYPE;
  v_role text;
  v_locator text;
  v_budget record;
  v_paid record;
BEGIN
  -- Match the existing ledger lock order before asking FinOps to finalize.
  SELECT e.* INTO v_execution
  FROM comind.cm_paid_api_execution e
  WHERE e.execution_id = p_execution_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown Test execution'; END IF;

  SELECT c.* INTO v_claim FROM comind.cm_ncap_test_claim c
  WHERE c.execution_id = p_execution_id FOR UPDATE;
  IF NOT FOUND OR v_claim.state NOT IN ('dispatching','uncertain','reconciled')
    OR v_claim.reservation_id IS DISTINCT FROM v_execution.reservation_id
    OR v_claim.proposal_id IS DISTINCT FROM v_execution.proposal_id
    OR v_claim.fingerprint IS DISTINCT FROM v_execution.provider_execution_fingerprint THEN
    RAISE EXCEPTION 'Test execution lacks matching dispatched claim';
  END IF;

  SELECT ar.execution_role INTO v_role
  FROM comind.cm_budget_authority_reservation ar
  JOIN comind.cm_budget_authority_binding b ON b.binding_id = ar.binding_id
  JOIN public.comind_workflow_cost_envelopes e ON e.id = b.envelope_id
  JOIN comind.cm_message m ON m.conv_id = b.conversation_id
  WHERE ar.reservation_id = v_claim.reservation_id
    AND b.binding_id = v_execution.binding_id
    AND e.environment = 'test' AND m.msg_id = p_message_id AND m.role = 'assistant';
  IF NOT FOUND OR v_role NOT IN ('root','draft','verifier','repair') THEN
    RAISE EXCEPTION 'Test settlement requires an assistant message in its bound conversation';
  END IF;
  v_locator := CASE WHEN v_role = 'root' THEN 'root' ELSE 'quality_gate.passes.' || v_role END;

  SELECT * INTO STRICT v_budget FROM comind.cm_finalize_paid_provider_message_execution(
    v_claim.reservation_id, p_message_id, v_locator, 'governed_provider_message_settlement');
  SELECT * INTO STRICT v_paid FROM comind.cm_reconcile_paid_api_execution_from_message(
    p_execution_id, p_message_id, v_locator);
  IF v_paid.receipt_id IS NULL OR v_paid.usage_event_id IS NULL
    OR v_paid.usage_event_id IS DISTINCT FROM v_budget.usage_event_id THEN
    RAISE EXCEPTION 'Test settlement lacks a matching cost receipt';
  END IF;
  IF v_claim.state <> 'reconciled'
    AND NOT comind.cm_ncap_readback_test_reconciliation(p_execution_id) THEN
    RAISE EXCEPTION 'Test settlement did not reconcile the claim';
  END IF;

  RETURN QUERY SELECT v_paid.usage_event_id, v_paid.receipt_id,
    v_claim.state = 'reconciled' AND v_budget.idempotent AND v_paid.idempotent;
END;
$$;

REVOKE ALL ON FUNCTION comind.cm_ncap_settle_test_assistant_execution(uuid,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_settle_test_assistant_execution(uuid,uuid)
  TO service_role;

COMMIT;
