-- Isolated PostgreSQL 17 fixture. Run from a new database with psql -X -v ON_ERROR_STOP=1.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE ROLE supabase_auth_admin;
CREATE SCHEMA auth;
CREATE SCHEMA comind;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email_confirmed_at timestamptz, deleted_at timestamptz);
CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid NOT NULL, not_after timestamptz);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog
AS $$ SELECT current_setting('request.jwt.claims', true)::jsonb $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE SET search_path=pg_catalog
AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
CREATE TABLE comind.cm_actor(actor_id uuid PRIMARY KEY, kind text, handle text, meta jsonb, email text, display_name text);
CREATE TABLE comind.cm_identity_provider(idp_id uuid PRIMARY KEY, name text, config jsonb);
CREATE TABLE comind.cm_identity(identity_id uuid PRIMARY KEY, actor_id uuid, idp_id uuid, subject text);

INSERT INTO auth.users VALUES
  ('10000000-0000-4000-8000-000000000001',now(),NULL),
  ('10000000-0000-4000-8000-000000000002',now(),NULL);
INSERT INTO auth.sessions VALUES
  ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',NULL),
  ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',NULL);
INSERT INTO comind.cm_actor VALUES
  ('30000000-0000-4000-8000-000000000001','person','prism-ger-005-synthetic-test-actor',
   '{"owner":"GER-005","environment":"Test","synthetic":true}',NULL,NULL);
INSERT INTO comind.cm_identity_provider VALUES
  ('40000000-0000-4000-8000-000000000001','supabase-auth-test','{"owner":"GER-005","environment":"Test","synthetic":true}');
INSERT INTO comind.cm_identity VALUES
  ('50000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001',
   '40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001');

\ir ../migrations/20261030133633_ger_002_epistemic_case_persistence_contract.sql
\ir ../migrations/20261124_001_ger005_test_consent.sql
\ir ../migrations/20261130_002_ger005_test_twin_eligibility.sql
INSERT INTO comind.cm_ger005_test_consent_event(actor_id,decision)
VALUES ('30000000-0000-4000-8000-000000000001','allow');
\ir ../migrations/20261201_001_ger005_test_consent_scope.sql
\ir ../migrations/20261201_001_ger005_test_consent_scope.sql

SET ROLE authenticated;
SET request.jwt.claims='{"sub":"10000000-0000-4000-8000-000000000001","session_id":"20000000-0000-4000-8000-000000000001"}';
DO $checks$
DECLARE
  allowed uuid;
  denied uuid;
  replayed uuid;
  result record;
BEGIN
  IF EXISTS (SELECT FROM public.cm_ger005_test_consent_current())
    OR EXISTS (SELECT FROM public.cm_ger005_test_twin_eligibility()) THEN
    RAISE EXCEPTION 'Legacy actor-only consent became effective';
  END IF;
  BEGIN
    PERFORM public.cm_ger005_test_consent_decide('allow');
    RAISE EXCEPTION 'Legacy write remains executable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  SELECT event_id INTO STRICT allowed FROM public.cm_ger005_test_consent_decide('allow',NULL,'60000000-0000-4000-8000-000000000001');
  SELECT * INTO STRICT result FROM public.cm_ger005_test_twin_eligibility();
  IF result.item_value IS DISTINCT FROM '2026-11-12' OR result.source_ref IS DISTINCT FROM 'src:atlas:04' THEN
    RAISE EXCEPTION 'Expected one corrected item';
  END IF;
  SELECT event_id INTO STRICT denied FROM public.cm_ger005_test_consent_decide('deny',allowed,'60000000-0000-4000-8000-000000000002');
  SELECT event_id INTO STRICT replayed FROM public.cm_ger005_test_consent_decide('deny',allowed,'60000000-0000-4000-8000-000000000002');
  IF denied IS DISTINCT FROM replayed THEN RAISE EXCEPTION 'Retry changed the durable receipt'; END IF;
  BEGIN
    PERFORM public.cm_ger005_test_consent_decide('allow',allowed,'60000000-0000-4000-8000-000000000003');
    RAISE EXCEPTION 'Stale Allow superseded Deny';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
  SELECT * INTO STRICT result FROM public.cm_ger005_test_twin_eligibility();
  IF result.event_id IS DISTINCT FROM denied OR result.item_value IS NOT NULL OR result.source_ref IS NOT NULL THEN
    RAISE EXCEPTION 'Deny did not suppress the item and source';
  END IF;
  PERFORM public.cm_ger005_test_consent_decide('allow',denied,'60000000-0000-4000-8000-000000000004');
END;
$checks$;
RESET ROLE;

-- A later active supersession hides the fixed corrected observation.
WITH previous AS (
  SELECT case_id,object_id FROM comind.cm_epistemic_object WHERE object_key='ger-005b:test:atlas-release:corrected'
), newer AS (
  INSERT INTO comind.cm_epistemic_object
    (case_id,object_key,object_type,initial_state,summary,content_digest,created_at,created_by_ref)
  SELECT case_id,'fixture:next-atlas-correction','observation','observed','Another fictional correction',
    repeat('a',64),now(),'fixture:ger-005b' FROM previous
  RETURNING case_id,object_id
)
INSERT INTO comind.cm_epistemic_relationship
  (relationship_key,case_id,subject_object_id,predicate,object_object_id,relationship_digest,created_at,created_by_ref)
SELECT 'fixture:next-atlas-supersession',n.case_id,n.object_id,'supersedes',p.object_id,
  repeat('b',64),now(),'fixture:ger-005b'
FROM newer n JOIN previous p USING (case_id);
SET ROLE authenticated;
DO $checks$
DECLARE result record;
BEGIN
  SELECT * INTO STRICT result FROM public.cm_ger005_test_twin_eligibility();
  IF result.decision IS DISTINCT FROM 'allow' OR result.item_value IS NOT NULL OR result.source_ref IS NOT NULL THEN
    RAISE EXCEPTION 'Later correction did not hide the superseded item';
  END IF;
END;
$checks$;
RESET ROLE;

-- Each ambiguous principal must fail before any current consent is returned.
INSERT INTO comind.cm_identity VALUES
  ('50000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000001',
   '40000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002');
SET ROLE authenticated;
DO $checks$
BEGIN
  BEGIN
    PERFORM public.cm_ger005_test_twin_eligibility();
    RAISE EXCEPTION 'Ambiguous actor authorized the original subject';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims','{"sub":"10000000-0000-4000-8000-000000000002","session_id":"20000000-0000-4000-8000-000000000002"}',false);
  BEGIN
    PERFORM public.cm_ger005_test_consent_current();
    RAISE EXCEPTION 'Ambiguous actor authorized the second subject';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$checks$;
RESET ROLE;
DELETE FROM comind.cm_identity WHERE identity_id='50000000-0000-4000-8000-000000000001';
SET ROLE authenticated;
DO $checks$
BEGIN
  IF EXISTS (SELECT FROM public.cm_ger005_test_twin_eligibility()) THEN
    RAISE EXCEPTION 'Replacement subject inherited the prior Allow';
  END IF;
END;
$checks$;
RESET ROLE;
UPDATE auth.users SET deleted_at=now() WHERE id='10000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
DO $checks$
BEGIN
  BEGIN
    PERFORM public.cm_ger005_test_consent_decide('allow',NULL,'60000000-0000-4000-8000-000000000005');
    RAISE EXCEPTION 'Deleted subject authorized';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$checks$;
RESET ROLE;
UPDATE auth.users SET deleted_at=NULL WHERE id='10000000-0000-4000-8000-000000000002';
DELETE FROM auth.sessions WHERE id='20000000-0000-4000-8000-000000000002';
SET ROLE authenticated;
DO $checks$
BEGIN
  BEGIN
    PERFORM public.cm_ger005_test_twin_eligibility();
    RAISE EXCEPTION 'Ended session authorized';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END;
$checks$;
RESET ROLE;

DO $checks$
BEGIN
  IF (SELECT count(*) FROM comind.cm_ger005_test_consent_event) <> 4 THEN
    RAISE EXCEPTION 'Legacy history, scoped decisions, or retry count changed';
  END IF;
END;
$checks$;
\ir ../verification/20261201_001_ger005_test_consent_scope_verification.sql
