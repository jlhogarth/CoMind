-- Rollback-only verification. Simulated session claims exercise the installed scope.
-- This is not a genuine operator disposition or a publication authorization.
BEGIN;
DO $verify$
DECLARE
  v_digest constant text := '20e51de428188e339f04e9f37b54b007f7d62da122a7dc82f551ae290a8cada0';
  v_case_key constant text := 'ger-006:test:scheduler-review-v1';
  v_owner uuid;
  v_session uuid;
  v_receipt jsonb;
  v_replay jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM comind.cm_epistemic_case WHERE case_key=v_case_key) THEN
    RAISE EXCEPTION 'Use this synthetic proof before a real disposition exists';
  END IF;
  SELECT (a.meta->>'cfr_test_auth_user_id')::uuid INTO STRICT v_owner
  FROM comind.cm_conversation c JOIN comind.cm_actor a ON a.actor_id=c.owner_actor_id
  WHERE c.conv_id='4c21cce6-9f63-4de5-8796-9043489e1a30' AND c.metadata->>'ger_fixture'='scheduler-review-v1';
  SELECT s.id INTO STRICT v_session FROM auth.sessions s WHERE s.user_id=v_owner
    AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
  ORDER BY s.created_at DESC LIMIT 1;
  IF has_function_privilege('anon','public.operator_ger006_test_scheduler_review(text,text)','EXECUTE')
     OR has_function_privilege('service_role','public.operator_ger006_test_scheduler_review(text,text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.operator_ger006_test_scheduler_review(text,text)','EXECUTE')
     OR has_table_privilege('authenticated','comind.cm_epistemic_event','INSERT') THEN
    RAISE EXCEPTION 'Unexpected Test signing privileges';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',v_owner::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_owner,'session_id',v_session)::text,true);
  SET LOCAL ROLE authenticated;
  IF public.operator_ger006_test_scheduler_review(v_digest)->>'state' IS DISTINCT FROM 'awaiting_signature' THEN
    RAISE EXCEPTION 'Expected unsigned review';
  END IF;
  BEGIN
    PERFORM public.operator_ger006_test_scheduler_review(repeat('0',64));
    RAISE EXCEPTION 'Stale review accepted';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_owner,'session_id','00000000-0000-4000-8000-000000000001')::text,true);
  BEGIN
    PERFORM public.operator_ger006_test_scheduler_review(v_digest,'retain');
    RAISE EXCEPTION 'Unknown session could sign';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub','00000000-0000-4000-8000-000000000001','session_id',v_session)::text,true);
  BEGIN
    PERFORM public.operator_ger006_test_scheduler_review(v_digest,'retain');
    RAISE EXCEPTION 'Unrelated account could sign';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub',v_owner::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_owner,'session_id',v_session)::text,true);
  v_receipt := public.operator_ger006_test_scheduler_review(v_digest,'request_reconsideration');
  v_replay := public.operator_ger006_test_scheduler_review(v_digest,'request_reconsideration');
  IF v_receipt IS DISTINCT FROM v_replay OR v_receipt IS DISTINCT FROM public.operator_ger006_test_scheduler_review(v_digest)
    OR v_receipt->>'state' IS DISTINCT FROM 'signed' OR v_receipt->>'receiptDigest' IS NULL THEN
    RAISE EXCEPTION 'Signed receipt did not read back exactly';
  END IF;
  BEGIN
    PERFORM public.operator_ger006_test_scheduler_review(v_digest,'retain');
    RAISE EXCEPTION 'A different disposition overwrote the receipt';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  RESET ROLE;
  IF (SELECT count(*) FROM comind.cm_epistemic_event e JOIN comind.cm_epistemic_case c USING(case_id)
      WHERE c.case_key=v_case_key) <> 2 THEN RAISE EXCEPTION 'Unexpected journal event count'; END IF;
END $verify$;
SELECT 'PASS: scope, stale digest, durable receipt, duplicate replay and conflict' AS verification;
ROLLBACK;
