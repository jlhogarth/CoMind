BEGIN;

CREATE OR REPLACE FUNCTION public.cm_ger005_test_block_google_signup(event jsonb)
RETURNS jsonb
LANGUAGE sql
SET search_path = ''
AS $$
  SELECT CASE
    WHEN event #>> '{user,app_metadata,provider}' = 'google'
      THEN jsonb_build_object(
        'error', jsonb_build_object('http_code', 403, 'message', 'Google signup is disabled for CoMind Test.')
      )
    ELSE '{}'::jsonb
  END;
$$;

REVOKE ALL ON FUNCTION public.cm_ger005_test_block_google_signup(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cm_ger005_test_block_google_signup(jsonb) TO supabase_auth_admin;

COMMIT;
