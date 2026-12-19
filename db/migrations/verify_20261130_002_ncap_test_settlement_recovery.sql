BEGIN;

DO $$
DECLARE
  v_claim comind.cm_ncap_test_claim%ROWTYPE;
  v_conversation uuid;
  v_meta jsonb;
  v_other_execution uuid := gen_random_uuid();
  v_message uuid;
  v_queued integer;
  v_result record;
BEGIN
  IF has_function_privilege('anon','comind.cm_ncap_enqueue_test_settlement(uuid,uuid,uuid[])','EXECUTE')
    OR has_function_privilege('authenticated','comind.cm_ncap_recover_test_settlements(uuid,integer)','EXECUTE')
    OR has_table_privilege('service_role','comind.cm_ncap_test_settlement_intent','SELECT')
    OR NOT has_function_privilege('service_role','comind.cm_ncap_recover_test_settlements(uuid,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected Test recovery privileges';
  END IF;
  SELECT c.* INTO STRICT v_claim FROM comind.cm_ncap_test_claim c
    JOIN public.ncap_ci_fixture f ON f.proposal_id = c.proposal_id WHERE f.name = 'race';
  SELECT b.conversation_id INTO STRICT v_conversation
    FROM comind.cm_budget_authority_binding b JOIN comind.cm_ncap_test_control c USING (binding_id)
    WHERE c.proposal_id = v_claim.proposal_id;
  v_meta := jsonb_build_object('provider','openai','model','synthetic-model','status','succeeded',
    'response_id','resp-synthetic-ncap-recovery','request_fingerprint',v_claim.fingerprint,
    'usage',jsonb_build_object('input_tokens',100,'output_tokens',20,'total_tokens',120),
    'cost',jsonb_build_object('estimated_cost_usd',0.01,'currency','USD',
      'rate_card_version','synthetic-ncap-fixture','pricing_source','synthetic_ncap_ci'));

  BEGIN
    WITH inserted AS (
      INSERT INTO comind.cm_message (conv_id,role,content,meta)
      VALUES (v_conversation,'assistant','Synthetic message that must roll back',v_meta)
      RETURNING conv_id,msg_id
    )
    SELECT comind.cm_ncap_enqueue_test_settlement(conv_id,msg_id,ARRAY[v_claim.execution_id,v_other_execution])
      INTO v_queued FROM inserted;
    RAISE EXCEPTION 'An unknown Test execution was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Test settlement execution or message binding conflicts' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM comind.cm_message WHERE conv_id = v_conversation AND role = 'assistant')
    OR EXISTS (SELECT 1 FROM comind.cm_ncap_test_settlement_intent WHERE execution_id = v_claim.execution_id) THEN
    RAISE EXCEPTION 'Message and settlement intent did not roll back together';
  END IF;

  BEGIN
    INSERT INTO comind.cm_message (conv_id,role,content,meta)
    VALUES (v_conversation,'assistant','Synthetic message with delayed evidence',v_meta - 'cost')
    RETURNING msg_id INTO v_message;
    PERFORM comind.cm_ncap_enqueue_test_settlement(v_conversation,v_message,ARRAY[v_claim.execution_id]);
    SELECT * INTO STRICT v_result FROM comind.cm_ncap_recover_test_settlements(v_claim.proposal_id,1);
    IF v_result.error_sqlstate IS NULL OR v_result.receipt_id IS NOT NULL
      OR NOT EXISTS (SELECT 1 FROM public.comind_cost_reservations
        WHERE id = v_claim.reservation_id AND status = 'reserved')
      OR NOT EXISTS (SELECT 1 FROM comind.cm_ncap_test_settlement_intent
        WHERE execution_id = v_claim.execution_id AND settled_at IS NULL
          AND last_error_sqlstate IS NOT NULL AND next_attempt_at > clock_timestamp()) THEN
      RAISE EXCEPTION 'Failed settlement did not retain retryable intent and reserved exposure';
    END IF;
    IF EXISTS (SELECT 1 FROM comind.cm_ncap_recover_test_settlements(v_claim.proposal_id,1)) THEN
      RAISE EXCEPTION 'Retry backoff did not suppress the failed intent';
    END IF;
    RAISE SQLSTATE 'PT001' USING MESSAGE = 'End isolated failure case';
  EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
  END;

  -- Mirror the assistant completion statement's INSERT ... RETURNING path.
  WITH inserted AS (
    INSERT INTO comind.cm_message (conv_id,role,content,meta)
    VALUES (v_conversation,'assistant','Synthetic assistant response for recovery',v_meta)
    RETURNING conv_id,msg_id
  ), settlement AS MATERIALIZED (
    SELECT msg_id,comind.cm_ncap_enqueue_test_settlement(conv_id,msg_id,ARRAY[v_claim.execution_id]) AS queued
    FROM inserted
  )
  SELECT msg_id,queued INTO STRICT v_message,v_queued FROM settlement;
  IF v_queued <> 1 OR v_message IS NULL OR EXISTS (
    SELECT 1 FROM comind.cm_ncap_recover_test_settlements(gen_random_uuid(),1)
  ) THEN
    RAISE EXCEPTION 'Test settlement intent was missing or escaped the proposal scope';
  END IF;
  RAISE NOTICE 'NCAP atomic publication, protected scope and failed retry verified';
END;
$$;

COMMIT;
