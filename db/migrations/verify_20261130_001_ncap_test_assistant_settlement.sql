BEGIN;

DO $$
DECLARE
  v_claim comind.cm_ncap_test_claim%ROWTYPE;
  v_conversation uuid;
  v_bad_message uuid;
  v_message uuid;
  v_meta jsonb;
  v_first record;
  v_replay record;
  v_denied boolean := false;
BEGIN
  IF has_function_privilege('anon','comind.cm_ncap_settle_test_assistant_execution(uuid,uuid)','EXECUTE')
    OR has_function_privilege('authenticated','comind.cm_ncap_settle_test_assistant_execution(uuid,uuid)','EXECUTE')
    OR NOT has_function_privilege('service_role','comind.cm_ncap_settle_test_assistant_execution(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected Test settlement grants';
  END IF;

  SELECT c.* INTO STRICT v_claim FROM comind.cm_ncap_test_claim c
  JOIN public.ncap_ci_fixture f ON f.proposal_id = c.proposal_id WHERE f.name = 'race';
  SELECT b.conversation_id INTO STRICT v_conversation
  FROM comind.cm_budget_authority_binding b JOIN comind.cm_ncap_test_control c USING (binding_id)
  WHERE c.proposal_id = v_claim.proposal_id;
  v_meta := jsonb_build_object('provider','openai','model','synthetic-model','status','succeeded',
    'response_id','resp-synthetic-ncap-settlement','request_fingerprint',v_claim.fingerprint,
    'usage',jsonb_build_object('input_tokens',100,'output_tokens',20,'total_tokens',120),
    'cost',jsonb_build_object('estimated_cost_usd',0.01,'currency','USD',
      'rate_card_version','synthetic-ncap-fixture','pricing_source','synthetic_ncap_ci'));

  INSERT INTO comind.cm_message (conv_id,role,content,meta)
  VALUES (v_conversation,'assistant','Synthetic message with a different execution fingerprint',
    jsonb_set(v_meta,'{request_fingerprint}',to_jsonb('sha256:' || repeat('f',64))))
  RETURNING msg_id INTO v_bad_message;
  BEGIN
    PERFORM comind.cm_ncap_settle_test_assistant_execution(v_claim.execution_id,v_bad_message);
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'Authoritative telemetry fingerprint conflicts%' THEN RAISE; END IF;
    v_denied := true;
  END;
  IF NOT v_denied OR EXISTS (SELECT 1 FROM public.comind_usage_events WHERE reservation_id = v_claim.reservation_id)
    OR EXISTS (SELECT 1 FROM comind.cm_budget_authority_telemetry WHERE reservation_id = v_claim.reservation_id)
    OR NOT EXISTS (SELECT 1 FROM public.comind_cost_reservations
      WHERE id = v_claim.reservation_id AND status = 'reserved')
    OR NOT EXISTS (SELECT 1 FROM comind.cm_ncap_test_claim
      WHERE execution_id = v_claim.execution_id AND state = 'uncertain') THEN
    RAISE EXCEPTION 'Conflicting Test telemetry did not roll back settlement';
  END IF;

  INSERT INTO comind.cm_message (conv_id,role,content,meta)
  VALUES (v_conversation,'assistant','Synthetic message matching the reserved execution',v_meta)
  RETURNING msg_id INTO v_message;
  SELECT * INTO STRICT v_first
  FROM comind.cm_ncap_settle_test_assistant_execution(v_claim.execution_id,v_message);
  SELECT * INTO STRICT v_replay
  FROM comind.cm_ncap_settle_test_assistant_execution(v_claim.execution_id,v_message);
  IF v_first.idempotent IS DISTINCT FROM false OR v_replay.idempotent IS DISTINCT FROM true
    OR v_first.usage_event_id IS DISTINCT FROM v_replay.usage_event_id
    OR v_first.receipt_id IS DISTINCT FROM v_replay.receipt_id
    OR (SELECT count(*) FROM public.comind_usage_events WHERE reservation_id = v_claim.reservation_id) <> 1
    OR (SELECT count(*) FROM comind.cm_api_cost_receipt WHERE execution_id = v_claim.execution_id) <> 1
    OR NOT EXISTS (SELECT 1 FROM comind.cm_ncap_test_claim WHERE execution_id = v_claim.execution_id
      AND state = 'reconciled') THEN
    RAISE EXCEPTION 'Test settlement did not retain an exact, replay-safe receipt';
  END IF;
  RAISE NOTICE 'NCAP settlement rollback, receipt readback, replay and role grants verified';
END;
$$;

ROLLBACK;
