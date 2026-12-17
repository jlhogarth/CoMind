-- Run in CoMind Test after binding. The checks exercise PostgreSQL claims and
-- roles. The protected app still needs an independent live signed-in check.
BEGIN;
DO $verification$
DECLARE
  v_case uuid;
  v_reviewer uuid;
  v_session uuid;
  v_other uuid;
  v_other_session uuid;
  v_result jsonb;
BEGIN
  SELECT b.case_id, o.user_id, s.id
    INTO STRICT v_case, v_reviewer, v_session
  FROM comind.cm_ger006_operational_test_binding AS b
  JOIN comind.cm_actor AS a ON a.actor_id=b.reviewer_actor_id
  JOIN comind.cm_agent_operations_operator AS o ON o.user_id::text=a.meta->>'cfr_test_auth_user_id'
  JOIN auth.sessions AS s ON s.user_id=o.user_id
  WHERE b.singleton AND (s.not_after IS NULL OR s.not_after>now())
  ORDER BY s.updated_at DESC NULLS LAST, s.id LIMIT 1;

  SELECT s.user_id, s.id INTO v_other, v_other_session
  FROM auth.sessions AS s JOIN auth.users AS u ON u.id=s.user_id
  WHERE s.user_id<>v_reviewer AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
    AND (s.not_after IS NULL OR s.not_after>now())
  ORDER BY s.updated_at DESC NULLS LAST, s.id LIMIT 1;

  IF has_function_privilege('anon','public.operator_ger006_operational_test_case(uuid)','EXECUTE')
    OR has_function_privilege('service_role','public.operator_ger006_operational_test_case(uuid)','EXECUTE')
    OR has_table_privilege('authenticated','comind.cm_ger006_operational_test_binding','SELECT')
    OR has_table_privilege('authenticated','comind.cm_epistemic_case','SELECT') THEN
    RAISE EXCEPTION 'Operational reader is not scoped to its expected role';
  END IF;

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_reviewer,'session_id',v_session)::text,true);
  v_result := public.operator_ger006_operational_test_case(v_case);
  IF v_result->>'caseId' IS DISTINCT FROM v_case::text
    OR v_result->>'reviewStatus' IS DISTINCT FROM 'awaiting_case_specific_review'
    OR v_result->>'rollover' IS DISTINCT FROM 'blocked' THEN
    RAISE EXCEPTION 'Authorized unsigned case did not recover';
  END IF;
  IF public.operator_ger006_operational_test_case(gen_random_uuid()) IS NOT NULL THEN
    RAISE EXCEPTION 'Unbound case unexpectedly visible';
  END IF;

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_reviewer,'session_id',gen_random_uuid())::text,true);
  IF public.operator_ger006_operational_test_case(v_case) IS NOT NULL THEN
    RAISE EXCEPTION 'Missing reviewer session unexpectedly authorized';
  END IF;

  IF v_other_session IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',v_other,'session_id',v_other_session)::text,true);
    IF public.operator_ger006_operational_test_case(v_case) IS NOT NULL THEN
      RAISE EXCEPTION 'Unrelated Test account unexpectedly authorized';
    END IF;
    RAISE NOTICE 'Unrelated Test account denied';
  ELSE
    RAISE NOTICE 'Unrelated active account unavailable for this check';
  END IF;
END
$verification$;
ROLLBACK;
