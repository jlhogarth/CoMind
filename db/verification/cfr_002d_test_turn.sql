SELECT
  pg_catalog.has_function_privilege('authenticated', 'public.operator_cfr_test_turn(uuid,text,uuid,text,integer)', 'EXECUTE') AS authenticated_can_call,
  NOT pg_catalog.has_function_privilege('anon', 'public.operator_cfr_test_turn(uuid,text,uuid,text,integer)', 'EXECUTE') AS anonymous_denied,
  NOT pg_catalog.has_function_privilege('service_role', 'public.operator_cfr_test_turn(uuid,text,uuid,text,integer)', 'EXECUTE') AS service_role_denied,
  (SELECT count(*) FROM comind.cm_conversation c JOIN comind.cm_project p ON p.project_id=c.project_id
   WHERE c.source='cfr_002d_hosted_test' AND c.metadata->>'cfr_test_write'='enabled' AND p.slug::text='cfr-002d-hosted-test')
   AS scoped_writable_fixtures;
