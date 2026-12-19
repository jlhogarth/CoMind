DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM comind.cm_foundry_capability WHERE capability_code='ncap.test.memory_pair' AND adapter='ncap.test' AND cost_bearing AND action='admit' AND max_authority='C2' AND target_kind='paid_api_proposal') THEN
    RAISE EXCEPTION 'Missing Test memory pair capability';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid='comind.cm_ncap_test_approver_is_eligible(uuid,uuid,uuid,text,text)'::regprocedure AND prosecdef AND proconfig=ARRAY['search_path=pg_catalog'] AND position('ncap.test.memory_pair' in prosrc)>0) OR has_function_privilege('authenticated','comind.cm_ncap_test_approver_is_eligible(uuid,uuid,uuid,text,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Invalid Test approver function or privileges';
  END IF;
END;
$$;
