-- GER-005B, CoMind Test only. Unscoped legacy receipts remain historical.
BEGIN;

ALTER TABLE comind.cm_ger005_test_consent_event
  ADD COLUMN IF NOT EXISTS binding_id uuid,
  ADD COLUMN IF NOT EXISTS auth_subject uuid,
  ADD COLUMN IF NOT EXISTS request_id uuid,
  ADD COLUMN IF NOT EXISTS expected_event_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS cm_ger005_test_consent_request
  ON comind.cm_ger005_test_consent_event(binding_id, auth_subject, request_id)
  WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS cm_ger005_test_consent_binding_latest
  ON comind.cm_ger005_test_consent_event(actor_id, binding_id, auth_subject, decision_seq DESC)
  WHERE binding_id IS NOT NULL;

CREATE OR REPLACE FUNCTION comind.cm_ger005_test_identity_for_actor(p_actor uuid)
RETURNS TABLE(binding_id uuid, auth_subject uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $$
  WITH candidates AS (
    SELECT i.identity_id, i.subject, count(*) OVER () AS binding_count
    FROM comind.cm_actor a
    JOIN comind.cm_identity i ON i.actor_id=a.actor_id
    JOIN comind.cm_identity_provider p ON p.idp_id=i.idp_id
    WHERE a.actor_id=p_actor AND a.handle='prism-ger-005-synthetic-test-actor'
      AND a.kind='person' AND a.email IS NULL AND a.display_name IS NULL
      AND a.meta='{"owner":"GER-005","environment":"Test","synthetic":true}'::jsonb
      AND p.name='supabase-auth-test' AND p.config=a.meta
  )
  SELECT c.identity_id,u.id
  FROM candidates c JOIN auth.users u ON u.id::text=c.subject
  WHERE c.binding_count=1 AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION comind.cm_ger005_test_bound_consent_scope()
RETURNS TABLE(actor_id uuid, binding_id uuid, auth_subject uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $$
  SELECT a.actor_id,b.binding_id,b.auth_subject
  FROM comind.cm_actor a
  CROSS JOIN LATERAL comind.cm_ger005_test_identity_for_actor(a.actor_id) b
  WHERE a.handle='prism-ger-005-synthetic-test-actor' AND b.auth_subject=auth.uid()
    AND EXISTS (
      SELECT 1 FROM auth.sessions s
      WHERE s.id=(auth.jwt()->>'session_id')::uuid AND s.user_id=b.auth_subject
        AND (s.not_after IS NULL OR s.not_after > statement_timestamp())
    );
$$;

-- Keep the earlier private entry point compatible with the stricter binding.
CREATE OR REPLACE FUNCTION comind.cm_ger005_test_bound_actor()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT s.actor_id FROM comind.cm_ger005_test_bound_consent_scope() s;
$$;

CREATE OR REPLACE FUNCTION comind.cm_ger005_test_current_for_binding(p_actor uuid, p_binding uuid, p_subject uuid)
RETURNS TABLE(event_id uuid, decision text, decided_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $$
  SELECT e.event_id,e.decision,e.decided_at
  FROM comind.cm_ger005_test_consent_event e
  WHERE e.actor_id=p_actor AND e.binding_id=p_binding AND e.auth_subject=p_subject
    AND e.purpose='digital-twin-synthetic-test'
  ORDER BY e.decision_seq DESC LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.cm_ger005_test_consent_current()
RETURNS TABLE(event_id uuid, decision text, decided_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE scope record;
BEGIN
  SELECT * INTO scope FROM comind.cm_ger005_test_bound_consent_scope();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'active signed Test subject binding required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT * FROM comind.cm_ger005_test_current_for_binding(scope.actor_id,scope.binding_id,scope.auth_subject);
END;
$$;

CREATE OR REPLACE FUNCTION public.cm_ger005_test_consent_decide(
  p_decision text, p_expected_event_id uuid, p_request_id uuid
)
RETURNS TABLE(event_id uuid, decision text, decided_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  scope record;
  prior comind.cm_ger005_test_consent_event%ROWTYPE;
  latest_id uuid;
BEGIN
  IF p_request_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('allow','deny') THEN
    RAISE EXCEPTION 'invalid Test consent request' USING ERRCODE='22023';
  END IF;
  SELECT * INTO scope FROM comind.cm_ger005_test_bound_consent_scope();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'active signed Test subject binding required' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ger005-test-consent:' || scope.actor_id::text,0));
  SELECT * INTO scope FROM comind.cm_ger005_test_bound_consent_scope();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'active signed Test subject binding required' USING ERRCODE='42501';
  END IF;
  SELECT e.* INTO prior FROM comind.cm_ger005_test_consent_event e
  WHERE e.actor_id=scope.actor_id AND e.binding_id=scope.binding_id
    AND e.auth_subject=scope.auth_subject AND e.request_id=p_request_id;
  IF FOUND THEN
    IF prior.decision IS DISTINCT FROM p_decision OR prior.expected_event_id IS DISTINCT FROM p_expected_event_id THEN
      RAISE EXCEPTION 'Test consent request ID was already used' USING ERRCODE='22023';
    END IF;
    RETURN QUERY SELECT prior.event_id,prior.decision,prior.decided_at;
    RETURN;
  END IF;
  SELECT c.event_id INTO latest_id
  FROM comind.cm_ger005_test_current_for_binding(scope.actor_id,scope.binding_id,scope.auth_subject) c;
  IF latest_id IS DISTINCT FROM p_expected_event_id THEN
    RAISE EXCEPTION 'Test consent changed. Review the current decision before deciding again.' USING ERRCODE='PT409';
  END IF;
  RETURN QUERY INSERT INTO comind.cm_ger005_test_consent_event AS e
    (actor_id,binding_id,auth_subject,request_id,expected_event_id,decision)
    VALUES (scope.actor_id,scope.binding_id,scope.auth_subject,p_request_id,p_expected_event_id,p_decision)
    RETURNING e.event_id,e.decision,e.decided_at;
END;
$$;

CREATE OR REPLACE FUNCTION comind.cm_ger005_test_read_eligibility(p_actor uuid)
RETURNS TABLE(event_id uuid, decision text, decided_at timestamptz, item_value text, source_ref text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $$
  WITH consent AS (
    SELECT c.*
    FROM comind.cm_ger005_test_identity_for_actor(p_actor) b
    CROSS JOIN LATERAL comind.cm_ger005_test_current_for_binding(p_actor,b.binding_id,b.auth_subject) c
  )
  SELECT consent.event_id,consent.decision,consent.decided_at,eligible.item_value,eligible.source_ref
  FROM consent
  LEFT JOIN LATERAL (
    SELECT o.content->>'value' AS item_value,o.canonical_ref AS source_ref
    FROM comind.cm_epistemic_case c
    JOIN comind.cm_epistemic_object o ON o.case_id=c.case_id
    JOIN comind.v_epistemic_object_state state ON state.case_id=c.case_id AND state.object_id=o.object_id
    WHERE consent.decision='allow' AND c.case_key='ger-005b:test:atlas-release'
      AND c.subject_ref='actor:' || p_actor::text AND c.environment='test'
      AND c.purpose='digital-twin-synthetic-test' AND c.case_payload->'synthetic'='true'::jsonb
      AND o.object_key='ger-005b:test:atlas-release:corrected' AND o.object_type='observation'
      AND state.current_state='observed' AND o.content->'synthetic'='true'::jsonb
      AND o.content->>'item'='launch_date' AND o.valid_from <= now()
      AND (o.valid_to IS NULL OR now() < o.valid_to)
      AND NOT EXISTS (
        SELECT 1 FROM comind.cm_epistemic_relationship newer
        WHERE newer.case_id=c.case_id AND newer.object_object_id=o.object_id
          AND newer.predicate='supersedes' AND newer.valid_from <= now()
          AND (newer.valid_to IS NULL OR now() < newer.valid_to)
      )
      AND EXISTS (
        SELECT 1 FROM comind.cm_epistemic_relationship r
        JOIN comind.cm_epistemic_object prior ON prior.case_id=r.case_id AND prior.object_id=r.object_object_id
        WHERE r.case_id=c.case_id AND r.subject_object_id=o.object_id AND r.predicate='supersedes'
          AND prior.object_key='ger-005b:test:atlas-release:original'
          AND r.valid_from <= now() AND (r.valid_to IS NULL OR now() < r.valid_to)
      )
  ) eligible ON true;
$$;

CREATE OR REPLACE FUNCTION public.cm_ger005_test_twin_eligibility()
RETURNS TABLE(event_id uuid, decision text, decided_at timestamptz, item_value text, source_ref text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  actor uuid := comind.cm_ger005_test_bound_actor();
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'signed Test subject binding required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT * FROM comind.cm_ger005_test_read_eligibility(actor);
END;
$$;

REVOKE ALL ON FUNCTION comind.cm_ger005_test_identity_for_actor(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION comind.cm_ger005_test_bound_consent_scope() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION comind.cm_ger005_test_current_for_binding(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.cm_ger005_test_consent_decide(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.cm_ger005_test_consent_decide(text,uuid,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.cm_ger005_test_consent_decide(text,uuid,uuid) TO authenticated;

COMMIT;
