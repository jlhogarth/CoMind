DO $$
DECLARE
  v_dispatch regprocedure := to_regprocedure('comind.cm_ncap_claim_test_dispatch(uuid,bigint)');
BEGIN
  IF v_dispatch IS NULL THEN
    RAISE EXCEPTION 'NCAP dispatch function missing';
  END IF;

  -- Verify the exact function body from 20261130_004, including its authority recheck.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc
    WHERE oid = v_dispatch
      AND prosecdef
      AND proconfig = ARRAY['search_path=pg_catalog']
      AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') =
        '10b735bb9956622bb685c36a3bab1a17ac3a931331220795465f6c7c2d6f0e75'
  ) THEN
    RAISE EXCEPTION 'NCAP dispatch approval recheck body or security configuration differs from 20261130_004';
  END IF;

  IF has_function_privilege('anon', v_dispatch, 'EXECUTE')
    OR has_function_privilege('authenticated', v_dispatch, 'EXECUTE')
    OR NOT has_function_privilege('service_role', v_dispatch, 'EXECUTE') THEN
    RAISE EXCEPTION 'NCAP dispatch approval recheck privileges invalid';
  END IF;

  RAISE NOTICE 'NCAP dispatch approval recheck body, security configuration, and execution privileges verified';
END;
$$;
