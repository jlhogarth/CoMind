BEGIN;

DO $$
DECLARE
  fn CONSTANT text := 'public.cm_ger005_test_block_google_signup(jsonb)';
BEGIN
  IF NOT has_function_privilege('supabase_auth_admin', fn, 'EXECUTE')
     OR has_function_privilege('anon', fn, 'EXECUTE')
     OR has_function_privilege('authenticated', fn, 'EXECUTE')
     OR has_function_privilege('service_role', fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected Google signup hook grants';
  END IF;
END;
$$;

SET LOCAL ROLE supabase_auth_admin;

DO $$
BEGIN
  IF public.cm_ger005_test_block_google_signup('{"user":{"app_metadata":{"provider":"google"}}}')
       #>> '{error,http_code}' IS DISTINCT FROM '403' THEN
    RAISE EXCEPTION 'New Google signup was not denied';
  END IF;

  IF public.cm_ger005_test_block_google_signup('{"user":{"app_metadata":{"provider":"email"}}}')
       IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION 'Existing email signup behavior was changed';
  END IF;

  IF public.cm_ger005_test_block_google_signup('{}') IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION 'An event without provider metadata should be left to normal Auth policy';
  END IF;
END;
$$;

ROLLBACK;
