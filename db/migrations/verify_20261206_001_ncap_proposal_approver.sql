DO $$
DECLARE
  v_expected record;
  v_function regprocedure;
BEGIN
  FOR v_expected IN SELECT * FROM (VALUES
      ('comind.cm_ncap_test_approver_is_eligible(uuid,uuid,uuid,text,text)','54b386b6969d5b6e99d16a53ee4b6e6443e3db0af73d9d71b549a8a4dea5488b',false),
      ('comind.cm_ncap_admit_test_request(uuid,text,text,text,text,numeric,bigint,bigint,integer,text,text)','4bc68256b7542306683ad34222104f5c5e6013c4022a518a386059bbe110ad29',true),
      ('comind.cm_ncap_claim_test_dispatch(uuid,bigint)','908d62e82407fbc020400bb83795b1d177dac6fa9b7c00fde19d42c372d49b30',true)
    ) AS checked(signature, body_sha256, service_can_execute)
  LOOP
    v_function := to_regprocedure(v_expected.signature);
    IF v_function IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc WHERE oid = v_function AND prosecdef
        AND proconfig = ARRAY['search_path=pg_catalog']
        AND encode(sha256(convert_to(prosrc,'UTF8')),'hex') = v_expected.body_sha256
    ) THEN
      RAISE EXCEPTION 'Unexpected NCAP approval function body: %', v_expected.signature;
    END IF;
    IF has_function_privilege('anon',v_function,'EXECUTE')
      OR has_function_privilege('authenticated',v_function,'EXECUTE')
      OR has_function_privilege('service_role',v_function,'EXECUTE') <> v_expected.service_can_execute THEN
      RAISE EXCEPTION 'Unexpected NCAP approval function privileges: %', v_expected.signature;
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class
      WHERE oid = to_regclass('comind.cm_ncap_test_proposal_approver') AND relrowsecurity)
    OR has_table_privilege('anon','comind.cm_ncap_test_proposal_approver','SELECT,UPDATE,INSERT,DELETE')
    OR has_table_privilege('authenticated','comind.cm_ncap_test_proposal_approver','SELECT,UPDATE,INSERT,DELETE')
    OR has_table_privilege('service_role','comind.cm_ncap_test_proposal_approver','SELECT,UPDATE,INSERT,DELETE') THEN
    RAISE EXCEPTION 'NCAP proposal approver table must remain private with RLS';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM comind.cm_foundry_capability
      WHERE capability_code = 'ncap.test.one_response' AND target_kind = 'paid_api_proposal'
        AND action = 'admit' AND adapter = 'ncap.test' AND max_authority = 'C2' AND cost_bearing) THEN
    RAISE EXCEPTION 'NCAP single-response Foundry capability is missing or differs';
  END IF;

  RAISE NOTICE 'NCAP exact proposal approver functions, private table and capability verified';
END;
$$;
