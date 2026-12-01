BEGIN;

CREATE TABLE IF NOT EXISTS comind.cm_ncap_test_settlement_intent (
  execution_id uuid PRIMARY KEY REFERENCES comind.cm_ncap_test_claim(execution_id) ON DELETE RESTRICT,
  message_id uuid NOT NULL REFERENCES comind.cm_message(msg_id) ON DELETE RESTRICT,
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  settled_at timestamptz,
  last_error_sqlstate text
);
CREATE INDEX IF NOT EXISTS cm_ncap_test_settlement_pending_idx
  ON comind.cm_ncap_test_settlement_intent(next_attempt_at,execution_id) WHERE settled_at IS NULL;
ALTER TABLE comind.cm_ncap_test_settlement_intent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE comind.cm_ncap_test_settlement_intent FROM PUBLIC,anon,authenticated,service_role;

-- Call only from the trusted assistant completion statement. IDs originate
-- from the canonical INSERT ... RETURNING and the governed Test receipts.
CREATE OR REPLACE FUNCTION comind.cm_ncap_enqueue_test_settlement(
  p_conversation_id uuid,p_message_id uuid,p_execution_ids uuid[]
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_execution_ids IS NULL OR cardinality(p_execution_ids) NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'Test settlement requires one to three assistant executions';
  END IF;
  INSERT INTO comind.cm_ncap_test_settlement_intent AS pending (execution_id,message_id)
  SELECT c.execution_id,p_message_id
  FROM comind.cm_ncap_test_claim c
  JOIN comind.cm_paid_api_execution e ON e.execution_id = c.execution_id
  JOIN comind.cm_budget_authority_binding b ON b.binding_id = e.binding_id
  JOIN public.comind_workflow_cost_envelopes env ON env.id = b.envelope_id
  JOIN comind.cm_message m ON m.msg_id = p_message_id AND m.conv_id = b.conversation_id
  WHERE c.execution_id = ANY(p_execution_ids)
    AND c.state IN ('dispatching','uncertain','reconciled')
    AND m.role = 'assistant' AND m.conv_id = p_conversation_id AND env.environment = 'test'
  ON CONFLICT (execution_id) DO UPDATE SET message_id = EXCLUDED.message_id
    WHERE pending.message_id = EXCLUDED.message_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> cardinality(p_execution_ids) THEN
    RAISE EXCEPTION 'Test settlement execution or message binding conflicts';
  END IF;
  RETURN v_count;
END;
$$;

-- Claim due intents in one bounded, proposal-specific pass. Each failed
-- settlement rolls back on its own and remains retryable after the worker exits.
CREATE OR REPLACE FUNCTION comind.cm_ncap_recover_test_settlements(
  p_proposal_id uuid,p_limit integer
) RETURNS TABLE (execution_id uuid,receipt_id uuid,error_sqlstate text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_intent record;
  v_receipt uuid;
  v_sqlstate text;
BEGIN
  IF p_proposal_id IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'Test recovery requires a proposal and a limit between one and ten';
  END IF;
  FOR v_intent IN
    SELECT q.execution_id,q.message_id FROM comind.cm_ncap_test_settlement_intent q
    JOIN comind.cm_ncap_test_claim c ON c.execution_id = q.execution_id
    WHERE c.proposal_id = p_proposal_id AND q.settled_at IS NULL
      AND q.next_attempt_at <= clock_timestamp()
    ORDER BY q.next_attempt_at,q.execution_id LIMIT p_limit
    FOR UPDATE OF q SKIP LOCKED
  LOOP
    BEGIN
      SELECT s.receipt_id INTO STRICT v_receipt
      FROM comind.cm_ncap_settle_test_assistant_execution(v_intent.execution_id,v_intent.message_id) s;
      UPDATE comind.cm_ncap_test_settlement_intent q
      SET settled_at = clock_timestamp(),last_error_sqlstate = NULL
      WHERE q.execution_id = v_intent.execution_id;
      RETURN QUERY SELECT v_intent.execution_id,v_receipt,NULL::text;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE;
      UPDATE comind.cm_ncap_test_settlement_intent q
      SET next_attempt_at = clock_timestamp() + interval '1 minute',last_error_sqlstate = v_sqlstate
      WHERE q.execution_id = v_intent.execution_id;
      RETURN QUERY SELECT v_intent.execution_id,NULL::uuid,v_sqlstate;
    END;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION comind.cm_ncap_enqueue_test_settlement(uuid,uuid,uuid[]) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION comind.cm_ncap_recover_test_settlements(uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_enqueue_test_settlement(uuid,uuid,uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_recover_test_settlements(uuid,integer) TO service_role;

COMMIT;
