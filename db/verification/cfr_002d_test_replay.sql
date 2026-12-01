-- Read-only catalog proof on the bound Test project.
SELECT
  pg_catalog.has_function_privilege('authenticated', 'public.operator_cfr_test_replay(uuid,uuid)', 'EXECUTE') AS authenticated_can_call,
  NOT pg_catalog.has_function_privilege('anon', 'public.operator_cfr_test_replay(uuid,uuid)', 'EXECUTE') AS anonymous_denied,
  NOT pg_catalog.has_function_privilege('service_role', 'public.operator_cfr_test_replay(uuid,uuid)', 'EXECUTE') AS service_role_denied,
  (SELECT prosecdef AND provolatile = 's' AND proconfig @> ARRAY['search_path=""']
   FROM pg_catalog.pg_proc WHERE oid = 'public.operator_cfr_test_replay(uuid,uuid)'::regprocedure) AS scoped_definer;
