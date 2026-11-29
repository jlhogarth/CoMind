DO $$
BEGIN
  IF to_regprocedure('comind.cm_ncap_claim_test_dispatch(uuid,bigint)') IS NULL THEN
    RAISE EXCEPTION 'NCAP dispatch function missing';
  END IF;
  IF has_function_privilege('anon','comind.cm_ncap_claim_test_dispatch(uuid,bigint)','EXECUTE')
    OR has_function_privilege('authenticated','comind.cm_ncap_claim_test_dispatch(uuid,bigint)','EXECUTE')
    OR NOT has_function_privilege('service_role','comind.cm_ncap_claim_test_dispatch(uuid,bigint)','EXECUTE') THEN
    RAISE EXCEPTION 'NCAP dispatch privileges invalid';
  END IF;
  RAISE NOTICE 'NCAP dispatch function and private execution privileges verified';
END;
$$;
