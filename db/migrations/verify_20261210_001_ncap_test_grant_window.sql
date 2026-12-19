DO $$
DECLARE
  helper regprocedure := 'comind.cm_ncap_test_approver_is_eligible(uuid,uuid,uuid,text,text)'::regprocedure;
  body text;
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid = helper
    AND prosecdef AND proconfig = ARRAY['search_path=pg_catalog'];
  IF body NOT LIKE '%s.expires_at <= g.expires_at%'
     OR body NOT LIKE '%s.expires_at <= p.approval_expires_at%'
     OR body NOT LIKE '%s.expires_at <= r.expires_at%'
     OR body NOT LIKE '%s.expires_at <= d.effective_until%'
     OR body LIKE '%p.approval_expires_at <= g.expires_at%'
     OR has_function_privilege('authenticated', helper, 'EXECUTE')
     OR has_function_privilege('anon', helper, 'EXECUTE')
     OR has_function_privilege('service_role', helper, 'EXECUTE') THEN
    RAISE EXCEPTION 'Test control deadline or privilege verification failed';
  END IF;
END;
$$;
