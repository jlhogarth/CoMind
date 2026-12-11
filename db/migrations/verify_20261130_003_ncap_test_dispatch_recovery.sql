BEGIN;

DO $$
DECLARE
  v_claim comind.cm_ncap_test_claim%ROWTYPE;
  v_envelope_id bigint;
  v_conversation_id uuid;
  v_message_id uuid;
  v_recovered record;
  v_settlement record;
BEGIN
  IF has_function_privilege('anon','comind.cm_ncap_recover_unconfirmed_test_dispatches(uuid,integer)','EXECUTE')
    OR has_function_privilege('authenticated','comind.cm_ncap_recover_unconfirmed_test_dispatches(uuid,integer)','EXECUTE')
    OR NOT has_function_privilege('service_role','comind.cm_ncap_recover_unconfirmed_test_dispatches(uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected interrupted dispatch recovery privileges';
  END IF;
  SELECT c.* INTO STRICT v_claim FROM comind.cm_ncap_test_claim c
    JOIN public.ncap_ci_fixture f ON f.proposal_id = c.proposal_id WHERE f.name = 'race';
  SELECT b.envelope_id,b.conversation_id INTO STRICT v_envelope_id,v_conversation_id
    FROM comind.cm_budget_authority_binding b JOIN comind.cm_ncap_test_control c USING (binding_id)
    WHERE c.proposal_id = v_claim.proposal_id;
  IF v_claim.state <> 'dispatching' OR EXISTS (
    SELECT 1 FROM comind.cm_ncap_recover_unconfirmed_test_dispatches(v_claim.proposal_id,1)
  ) THEN
    RAISE EXCEPTION 'Recovery changed a dispatch before its recorded expiry';
  END IF;

  UPDATE public.comind_cost_reservations SET expires_at = transaction_timestamp() - interval '1 second'
  WHERE id = v_claim.reservation_id;
  IF EXISTS (SELECT 1 FROM comind.cm_ncap_recover_unconfirmed_test_dispatches(gen_random_uuid(),1)) THEN
    RAISE EXCEPTION 'Unconfirmed dispatch recovery escaped its proposal';
  END IF;
  BEGIN
    INSERT INTO comind.cm_message (conv_id,role,content,meta)
    VALUES (v_conversation_id,'assistant','Synthetic persisted response','{}'::jsonb)
    RETURNING msg_id INTO v_message_id;
    PERFORM comind.cm_ncap_enqueue_test_settlement(v_conversation_id,v_message_id,ARRAY[v_claim.execution_id]);
    IF EXISTS (SELECT 1 FROM comind.cm_ncap_recover_unconfirmed_test_dispatches(v_claim.proposal_id,1)) THEN
      RAISE EXCEPTION 'Recovery reclassified a dispatch with a persisted settlement intent';
    END IF;
    RAISE SQLSTATE 'PT001' USING MESSAGE = 'End isolated published-response case';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;

  SELECT * INTO STRICT v_recovered
  FROM comind.cm_ncap_recover_unconfirmed_test_dispatches(v_claim.proposal_id,1);
  IF v_recovered.execution_id IS DISTINCT FROM v_claim.execution_id
    OR v_recovered.reservation_id IS DISTINCT FROM v_claim.reservation_id
    OR v_recovered.recorded_at < v_recovered.reservation_expires_at
    OR NOT EXISTS (SELECT 1 FROM comind.cm_ncap_test_claim WHERE execution_id = v_claim.execution_id
      AND state = 'uncertain' AND fingerprint = v_claim.fingerprint AND dispatch_recovered_at = v_recovered.recorded_at)
    OR NOT EXISTS (SELECT 1 FROM public.comind_cost_reservations WHERE id = v_claim.reservation_id
      AND status = 'reserved' AND finalized_cost IS NULL)
    OR EXISTS (SELECT 1 FROM public.comind_usage_events WHERE reservation_id = v_claim.reservation_id)
    OR comind.cm_ncap_claim_test_dispatch(v_claim.execution_id,v_claim.epoch) THEN
    RAISE EXCEPTION 'Unconfirmed recovery changed financial evidence or permitted redispatch';
  END IF;
  IF EXISTS (SELECT 1 FROM comind.cm_ncap_recover_unconfirmed_test_dispatches(v_claim.proposal_id,1))
    OR NOT comind.cm_ncap_mark_test_uncertain(v_claim.execution_id)
    OR comind.cm_ncap_mark_test_uncertain(gen_random_uuid()) THEN
    RAISE EXCEPTION 'Recovery or late failure reporting did not preserve the original claim';
  END IF;
  PERFORM public.comind_mark_stale_cost_reservations(v_envelope_id);
  IF NOT EXISTS (SELECT 1 FROM public.comind_cost_reservations WHERE id = v_claim.reservation_id AND status = 'stale')
    OR NOT EXISTS (SELECT 1 FROM public.comind_workflow_cost_envelopes WHERE id = v_envelope_id AND reserved_cost = 6) THEN
    RAISE EXCEPTION 'FinOps expiry released the uncertain provider exposure';
  END IF;

  INSERT INTO comind.cm_message (conv_id,role,content,meta)
  VALUES (v_conversation_id,'assistant','Synthetic late response',jsonb_build_object(
    'provider','openai','model','synthetic-model','status','succeeded',
    'response_id','resp-synthetic-ncap-after-recovery','request_fingerprint',v_claim.fingerprint,
    'usage',jsonb_build_object('input_tokens',100,'output_tokens',20,'total_tokens',120),
    'cost',jsonb_build_object('estimated_cost_usd',0.01,'currency','USD',
      'rate_card_version','synthetic-ncap-fixture','pricing_source','synthetic_ncap_ci')))
  RETURNING msg_id INTO v_message_id;
  PERFORM comind.cm_ncap_enqueue_test_settlement(v_conversation_id,v_message_id,ARRAY[v_claim.execution_id]);
  SELECT * INTO STRICT v_settlement FROM comind.cm_ncap_recover_test_settlements(v_claim.proposal_id,1);
  IF v_settlement.receipt_id IS NULL OR v_settlement.error_sqlstate IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM comind.cm_ncap_test_claim WHERE execution_id = v_claim.execution_id
      AND state = 'reconciled' AND dispatch_recovered_at = v_recovered.recorded_at)
    OR NOT comind.cm_ncap_mark_test_uncertain(v_claim.execution_id)
    OR (SELECT count(*) FROM public.comind_usage_events WHERE reservation_id = v_claim.reservation_id) <> 1 THEN
    RAISE EXCEPTION 'Late response failed to reconcile once against the same claim';
  END IF;
  RAISE NOTICE 'NCAP unconfirmed dispatch, preserved exposure, duplicate fencing and late settlement verified';
END;
$$;

ROLLBACK;
