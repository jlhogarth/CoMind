-- Explicit CoMind Test operation for the single GER-006 scheduler fixture.
-- The public wrapper authenticates the operator and writes only its canonical review event.
BEGIN;

CREATE OR REPLACE FUNCTION public.operator_ger006_test_scheduler_review(
  p_review_digest text,
  p_disposition text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_conversation constant uuid := '4c21cce6-9f63-4de5-8796-9043489e1a30';
  v_generation constant uuid := 'b282fcce-0e27-4626-8e89-7c1c84df6a23';
  v_review constant text := '20e51de428188e339f04e9f37b54b007f7d62da122a7dc82f551ae290a8cada0';
  v_record constant text := '2b38fdfb48ea4047fdb4f2c55f103931083126e845af3f9372261de6cb97b377';
  v_case_key constant text := 'ger-006:test:scheduler-review-v1';
  v_policy constant text := 'ger-006-test-scheduler-review-v1';
  v_sources constant jsonb := '["https://docs.github.com/en/actions/how-tos/troubleshoot-workflows","https://github.com/jlhogarth/CoMind/actions/runs/46577285323"]';
  v_expected constant text[] := ARRAY[
    'a9907e25e36165005ef7fe6b5d8ab603405bb2070729b87991fa898790e895db',
    '3f088e6e8aa313f3c36bd776f12eb135ed3f57b1ddd8cb72575b17eabf295513',
    '955dcaaf853f790fd5467c806fd00abea86fb8cffbfbeb145e7fda67dd625437'
  ];
  v_subject uuid := auth.uid();
  v_actor uuid;
  v_case_id uuid;
  v_prior_id uuid;
  v_signature comind.cm_epistemic_event%ROWTYPE;
  v_snapshot jsonb;
  v_payload jsonb;
  v_now timestamptz;
BEGIN
  IF p_disposition IS NOT NULL AND p_disposition NOT IN ('retain','request_reconsideration') THEN
    RAISE EXCEPTION 'Invalid Test review disposition' USING ERRCODE='22023';
  END IF;
  IF p_disposition IS NOT NULL THEN
    IF v_subject IS NULL OR p_review_digest IS DISTINCT FROM v_review THEN
      RAISE EXCEPTION 'Current signed Test review is required' USING ERRCODE='42501';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_case_key,0));
  END IF;
  SELECT a.actor_id INTO v_actor
  FROM comind.cm_conversation c
  JOIN comind.cm_project p ON p.project_id=c.project_id
  JOIN comind.cm_actor a ON a.actor_id=c.owner_actor_id
  JOIN comind.cm_agent_operations_operator o ON o.user_id=v_subject
  JOIN auth.users u ON u.id=v_subject
  WHERE c.conv_id=v_conversation AND c.source='cfr_002d_hosted_test'
    AND p.slug='cfr-002d-hosted-test' AND c.metadata->>'ger_fixture'='scheduler-review-v1'
    AND a.kind='person' AND a.meta->>'cfr_test_auth_user_id'=v_subject::text
    AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM auth.sessions s WHERE s.id::text=auth.jwt()->>'session_id'
        AND s.user_id=v_subject AND (s.not_after IS NULL OR s.not_after>clock_timestamp())
    );
  IF NOT FOUND THEN RAISE EXCEPTION 'Active Test reviewer session required' USING ERRCODE='42501'; END IF;
  IF p_review_digest IS DISTINCT FROM v_review OR (
    SELECT array_agg(e.event_sha256::text ORDER BY e.sequence_no)
    FROM comind.cm_conversation_capture_event e
    WHERE e.conv_id=v_conversation AND e.generation_id=v_generation AND e.source_system='cfr_002d_synthetic_provider'
  ) IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'Test review evidence changed' USING ERRCODE='PT409';
  END IF;
  v_snapshot := jsonb_build_object('conversation_id',v_conversation,'generation_id',v_generation,
    'record_digest',v_record,'review_digest',v_review,'capture_sha256',to_jsonb(v_expected),
    'scope','ger-006-scheduler-test','reviewer_actor_ref','actor:'||v_actor::text);
  SELECT c.case_id INTO v_case_id FROM comind.cm_epistemic_case c
  WHERE c.case_key=v_case_key AND c.environment='test' AND c.case_payload=v_snapshot;
  IF NOT FOUND AND EXISTS (SELECT 1 FROM comind.cm_epistemic_case WHERE case_key=v_case_key) THEN
    RAISE EXCEPTION 'Test review binding changed' USING ERRCODE='PT409';
  END IF;
  SELECT e.* INTO v_signature FROM comind.cm_epistemic_event e
  WHERE e.case_id=v_case_id AND e.event_key=v_case_key||':disposition';
  IF FOUND THEN
    IF v_signature.actor_ref IS DISTINCT FROM 'auth-subject:'||v_subject::text
      OR (p_disposition IS NOT NULL AND v_signature.event_payload->>'disposition' IS DISTINCT FROM p_disposition) THEN
      RAISE EXCEPTION 'Test review already has a different disposition' USING ERRCODE='PT409';
    END IF;
  ELSIF p_disposition IS NULL THEN
    RETURN jsonb_build_object('state','awaiting_signature','reviewDigest',v_review);
  ELSE
    v_now := clock_timestamp();
    IF v_case_id IS NULL THEN
      INSERT INTO comind.cm_epistemic_case(case_key,subject_ref,purpose,environment,initial_rigor_class,
        policy_version,data_classification,retention_profile_key,source_refs,opened_at,opened_by_ref,
        case_digest,case_payload)
      VALUES(v_case_key,'conversation:'||v_conversation::text,'Synthetic scheduler evidence review',
        'test',1,v_policy,'INTERNAL','ger-test',v_sources,v_now,'workflow:ger-006-test',
        encode(sha256(convert_to(v_snapshot::text,'UTF8')),'hex'),v_snapshot)
      RETURNING case_id INTO v_case_id;
      INSERT INTO comind.cm_epistemic_event(event_key,case_id,event_type,actor_ref,rationale,evidence_refs,
        source_refs,policy_version,recorded_at,event_digest,event_payload)
      VALUES(v_case_key||':open',v_case_id,'case_opened','workflow:ger-006-test','Bind exact scheduler review evidence',
        to_jsonb(v_expected),v_sources,v_policy,v_now,encode(sha256(convert_to(v_snapshot::text,'UTF8')),'hex'),v_snapshot)
      RETURNING event_id INTO v_prior_id;
    ELSE
      SELECT e.event_id INTO STRICT v_prior_id FROM comind.cm_epistemic_event e
      WHERE e.case_id=v_case_id AND e.event_key=v_case_key||':open';
    END IF;
    v_payload := v_snapshot || jsonb_build_object('disposition',p_disposition,'signed_subject',v_subject,
      'decided_at',v_now,'prior_event_id',v_prior_id,'source_refs',v_sources);
    INSERT INTO comind.cm_epistemic_event(event_key,case_id,prior_event_id,event_type,actor_ref,authority_ref,
      rationale,evidence_refs,source_refs,policy_version,recorded_at,event_digest,event_payload)
    VALUES(v_case_key||':disposition',v_case_id,v_prior_id,'review_recorded','auth-subject:'||v_subject::text,
      'existing-test-operator:'||v_actor::text,'Operator attested to the pinned Test review disposition',
      to_jsonb(v_expected),v_sources,v_policy,v_now,encode(sha256(convert_to(v_payload::text,'UTF8')),'hex'),v_payload)
    RETURNING * INTO v_signature;
  END IF;
  RETURN jsonb_build_object('state','signed','receiptId',v_signature.event_id,
    'disposition',v_signature.event_payload->>'disposition','decidedAt',v_signature.recorded_at,
    'reviewDigest',v_review,'receiptDigest',v_signature.event_digest);
END;
$$;

REVOKE ALL ON FUNCTION public.operator_ger006_test_scheduler_review(text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.operator_ger006_test_scheduler_review(text,text) TO authenticated;
COMMIT;
