-- GER-005B: one fictional Test case; never apply to Production.
BEGIN;

DO $fixture$
DECLARE
  actor_id uuid;
  actor_count integer;
  fixture_case comind.cm_epistemic_case%ROWTYPE;
  original_id uuid;
  corrected_id uuid;
  correction_id uuid;
  prior_event uuid;
  s record;
  fixture_key CONSTANT text := 'ger-005b:test:atlas-release';
  evidence CONSTANT text := 'sha256:a6cca3e17bd7500969c6cac72ec0e3c0556a8922f4777d76799378478ea098e7';
  actor_ref CONSTANT text := 'fixture:ger-005b';
  authority CONSTANT text := 'github:jlhogarth/CoMind#584';
  start_time CONSTANT timestamptz := '2026-11-01T00:00:00Z';
  correction_time CONSTANT timestamptz := '2026-11-10T00:00:00Z';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(fixture_key));
  SELECT count(*), min(a.actor_id::text)::uuid INTO actor_count, actor_id
  FROM comind.cm_actor a
  JOIN comind.cm_identity i ON i.actor_id=a.actor_id
  JOIN comind.cm_identity_provider p ON p.idp_id=i.idp_id
  JOIN auth.users u ON u.id::text=i.subject
  WHERE a.handle='prism-ger-005-synthetic-test-actor'
    AND a.meta='{"owner":"GER-005","environment":"Test","synthetic":true}'::jsonb
    AND a.email IS NULL AND a.display_name IS NULL
    AND p.name='supabase-auth-test' AND p.config=a.meta
    AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL;
  IF actor_count <> 1 THEN
    RAISE EXCEPTION 'GER-005B requires one confirmed Test subject for the fixture';
  END IF;

  SELECT * INTO fixture_case FROM comind.cm_epistemic_case WHERE case_key=fixture_key;
  IF FOUND THEN
    IF fixture_case.environment <> 'test'
      OR fixture_case.purpose <> 'digital-twin-synthetic-test'
      OR fixture_case.subject_ref <> 'actor:' || actor_id::text
      OR fixture_case.case_payload <> jsonb_build_object('synthetic',true,'reference',evidence)
      OR (SELECT count(*) FROM comind.cm_epistemic_object WHERE case_id=fixture_case.case_id) <> 2
      OR (SELECT count(*) FROM comind.cm_epistemic_relationship WHERE case_id=fixture_case.case_id AND predicate='supersedes') <> 1
      OR (SELECT count(*) FROM comind.cm_epistemic_event WHERE case_id=fixture_case.case_id) <> 4 THEN
      RAISE EXCEPTION 'GER-005B fixture identity or lineage collision';
    END IF;
    RETURN;
  END IF;

  INSERT INTO comind.cm_epistemic_case
    (case_key,subject_ref,purpose,environment,initial_rigor_class,policy_version,data_classification,
     retention_profile_key,source_refs,opened_at,opened_by_ref,authority_ref,case_digest,case_payload)
  VALUES
    (fixture_key,'actor:' || actor_id::text,'digital-twin-synthetic-test','test',1,
     'ger-005-v1','INTERNAL','DURABLE-EVIDENCE',jsonb_build_array(evidence),start_time,actor_ref,authority,
     encode(sha256(convert_to(jsonb_build_array(fixture_key,actor_id,evidence)::text,'UTF8')),'hex'),
     jsonb_build_object('synthetic',true,'reference',evidence))
  RETURNING * INTO fixture_case;

  INSERT INTO comind.cm_epistemic_event
    (event_key,case_id,event_type,actor_ref,authority_ref,rationale,source_refs,policy_version,recorded_at,event_digest)
  VALUES
    (fixture_key || ':open',fixture_case.case_id,'case_opened',actor_ref,authority,
     'Open the fictional Atlas release-date eligibility case.',jsonb_build_array(evidence),'ger-005-v1',start_time,
     encode(sha256(convert_to(jsonb_build_array(fixture_key,'case_opened',evidence)::text,'UTF8')),'hex'))
  RETURNING event_id INTO prior_event;

  FOR s IN SELECT * FROM (VALUES
    ('original','2026-11-05','hist:atlas:launch_date:2026-11-05',start_time,correction_time),
    ('corrected','2026-11-12','src:atlas:04',correction_time,NULL::timestamptz)
  ) AS records(label,item_value,source_ref,valid_from,valid_to)
  ORDER BY records.valid_from
  LOOP
    INSERT INTO comind.cm_epistemic_object
      (case_id,object_key,object_type,initial_state,summary,canonical_ref,source_refs,valid_from,valid_to,
       content,content_digest,created_at,created_by_ref)
    VALUES
      (fixture_case.case_id,fixture_key || ':' || s.label,'observation','observed',
       'Fictional Atlas release date',s.source_ref,jsonb_build_array(s.source_ref,evidence),s.valid_from,s.valid_to,
       jsonb_build_object('item','launch_date','value',s.item_value,'synthetic',true),
       encode(sha256(convert_to(jsonb_build_array(fixture_key,s.label,s.item_value,s.source_ref,evidence)::text,'UTF8')),'hex'),
       s.valid_from,actor_ref)
    RETURNING object_id INTO corrected_id;
    IF s.label='original' THEN original_id := corrected_id; END IF;

    INSERT INTO comind.cm_epistemic_event
      (event_key,case_id,prior_event_id,event_type,target_object_id,actor_ref,authority_ref,rationale,
       source_refs,policy_version,recorded_at,event_digest)
    VALUES
      (fixture_key || ':' || s.label || ':record',fixture_case.case_id,prior_event,'object_recorded',corrected_id,
       actor_ref,authority,'Record a fictional source-linked release-date observation.',jsonb_build_array(s.source_ref,evidence),
       'ger-005-v1',s.valid_from,
       encode(sha256(convert_to(jsonb_build_array(fixture_key,'object_recorded',s.label,s.source_ref,evidence)::text,'UTF8')),'hex'))
    RETURNING event_id INTO prior_event;
  END LOOP;

  INSERT INTO comind.cm_epistemic_relationship
    (relationship_key,case_id,subject_object_id,predicate,object_object_id,evidence_refs,source_refs,valid_from,
     relationship_digest,created_at,created_by_ref)
  VALUES
    (fixture_key || ':supersedes',fixture_case.case_id,corrected_id,'supersedes',original_id,
     jsonb_build_array(evidence),jsonb_build_array('src:atlas:04'),correction_time,
     encode(sha256(convert_to(jsonb_build_array(fixture_key,'corrected','supersedes','original',evidence)::text,'UTF8')),'hex'),
     correction_time,actor_ref)
  RETURNING relationship_id INTO correction_id;

  INSERT INTO comind.cm_epistemic_event
    (event_key,case_id,prior_event_id,event_type,target_relationship_id,actor_ref,authority_ref,rationale,
     evidence_refs,source_refs,policy_version,recorded_at,event_digest)
  VALUES
    (fixture_key || ':link',fixture_case.case_id,prior_event,'relationship_recorded',correction_id,actor_ref,authority,
     'Link the corrected fictional observation to its superseded predecessor.',jsonb_build_array(evidence),
     jsonb_build_array('src:atlas:04'),'ger-005-v1',correction_time,
     encode(sha256(convert_to(jsonb_build_array(fixture_key,'relationship_recorded',evidence)::text,'UTF8')),'hex'));
END;
$fixture$;

-- Private reader reused for independent readback by the database administrator.
CREATE OR REPLACE FUNCTION comind.cm_ger005_test_read_eligibility(p_actor uuid)
RETURNS TABLE(event_id uuid, decision text, decided_at timestamptz, item_value text, source_ref text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $$
  WITH consent AS (
    SELECT e.event_id,e.decision,e.decided_at
    FROM comind.cm_ger005_test_consent_event e
    WHERE e.actor_id=p_actor AND e.purpose='digital-twin-synthetic-test'
    ORDER BY e.decision_seq DESC LIMIT 1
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

REVOKE ALL ON FUNCTION comind.cm_ger005_test_read_eligibility(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.cm_ger005_test_twin_eligibility() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.cm_ger005_test_twin_eligibility() TO authenticated;

COMMIT;
