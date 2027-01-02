DO $$
DECLARE v_signature text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class
    WHERE oid = 'comind.cm_ncap_native_test_binding'::regclass)
    OR has_table_privilege('service_role','comind.cm_ncap_native_test_binding','UPDATE')
    OR has_table_privilege('authenticated','comind.cm_ncap_native_test_binding','SELECT')
    OR NOT EXISTS (SELECT 1 FROM comind.cm_foundry_capability
      WHERE capability_code = 'ncap.test.conversations' AND action = 'admit'
        AND target_kind = 'paid_api_proposal' AND max_authority = 'C2'
        AND cost_bearing AND adapter = 'ncap.test') THEN
    RAISE EXCEPTION 'Native mirror privilege or capability mismatch';
  END IF;

  FOREACH v_signature IN ARRAY ARRAY[
    'comind.cm_ncap_read_native_test_binding(uuid,uuid,uuid,text,text,text,text)',
    'comind.cm_ncap_renew_native_test_window(uuid,uuid,uuid,text,text,text,text)',
    'comind.cm_ncap_native_test_cleanup(uuid,uuid,text,text,text,text,text,text,text[])'
  ] LOOP
    IF NOT has_function_privilege('service_role',v_signature,'EXECUTE')
      OR has_function_privilege('anon',v_signature,'EXECUTE')
      OR has_function_privilege('authenticated',v_signature,'EXECUTE')
      OR NOT EXISTS (SELECT 1 FROM pg_proc
        WHERE oid = v_signature::regprocedure AND prosecdef
          AND 'search_path=pg_catalog' = ANY(proconfig)) THEN
      RAISE EXCEPTION 'Native function privilege or search path mismatch: %', v_signature;
    END IF;
  END LOOP;
END;
$$;
