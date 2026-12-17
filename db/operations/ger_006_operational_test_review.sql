-- CoMind Test only. Installation assigns no review authority.
BEGIN;

CREATE TABLE IF NOT EXISTS comind.cm_ger006_operational_test_review_grant (
  case_id uuid PRIMARY KEY REFERENCES comind.cm_epistemic_case(case_id),
  reviewer_actor_id uuid NOT NULL REFERENCES comind.cm_actor(actor_id),
  case_digest text NOT NULL CHECK (case_digest ~ '^[0-9a-f]{64}$'),
  source_digest text NOT NULL CHECK (source_digest ~ '^[0-9a-f]{64}$'),
  authority_ref text NOT NULL CHECK (length(btrim(authority_ref)) BETWEEN 1 AND 1024),
  expires_at timestamptz NOT NULL
);
ALTER TABLE comind.cm_ger006_operational_test_review_grant ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE comind.cm_ger006_operational_test_review_grant FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.operator_ger006_operational_test_review(
  p_case_id uuid, p_case_digest text, p_source_digest text DEFAULT NULL, p_disposition text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  v_case jsonb;
  v_subject uuid := auth.uid();
  v_binding comind.cm_ger006_operational_test_review_grant%ROWTYPE;
  v_open uuid;
  v_source_count integer;
  v_source jsonb;
  v_source_digest text;
  v_source_revision text;
  v_existing comind.cm_epistemic_event%ROWTYPE;
  v_payload jsonb;
  v_now timestamptz;
BEGIN
  IF p_disposition IS NOT NULL AND p_disposition NOT IN ('revise', 'defer') THEN
    RAISE EXCEPTION 'Invalid disposition' USING ERRCODE='22023';
  END IF;

  IF p_disposition IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('ger-006-operational:'||p_case_id::text, 0));
  END IF;

  -- The same reader enforces the bound Test case, user, live session and opening event.
  v_case := public.operator_ger006_operational_test_case(p_case_id);
  IF v_case IS NULL THEN RAISE EXCEPTION 'Case not found' USING ERRCODE='42501'; END IF;
  IF v_case->>'caseDigest' IS DISTINCT FROM p_case_digest THEN
    RAISE EXCEPTION 'Case evidence changed' USING ERRCODE='PT409';
  END IF;
  v_open := (v_case->>'openingEventId')::uuid;

  SELECT c.case_payload->>'source_revision' INTO STRICT v_source_revision
  FROM comind.cm_epistemic_case c WHERE c.case_id=p_case_id;

  SELECT count(*), jsonb_agg(to_jsonb(source))->0 INTO v_source_count, v_source
  FROM (
    SELECT r.id AS receipt_id, r.details->>'scheduledFor' AS scheduled_for,
      r.details->>'checkedAt' AS observed_at, (r.details->>'policyVersion')::integer AS policy_version,
      r.details->>'size' AS size_class, r.details->>'rollover' AS rollover
    FROM comind_drb_test.runbook_binding b
    CROSS JOIN LATERAL comind_drb_test.scheduler_receipt(b.volume_id, (v_case->>'scheduledFor')::timestamptz) r
  ) source;

  IF v_source_count<>1 OR v_source->>'receipt_id' IS DISTINCT FROM v_case->>'receiptId'
    OR v_source->>'scheduled_for' IS DISTINCT FROM v_case->>'scheduledFor'
    OR v_source->>'observed_at' IS DISTINCT FROM v_case->>'observedAt'
    OR v_source->>'rollover' IS DISTINCT FROM 'blocked'
    OR v_source->>'policy_version' IS DISTINCT FROM '1'
    OR coalesce(v_source->>'size_class','') NOT IN ('below_review','review','escalation')
    OR NOT coalesce(v_source_revision ~ '^[0-9a-f]{40}$', false) THEN
    RAISE EXCEPTION 'Source evidence changed' USING ERRCODE='PT409';
  END IF;
  v_source_digest := encode(sha256(convert_to(v_source::text, 'UTF8')), 'hex');
  IF p_disposition IS NOT NULL AND p_source_digest IS DISTINCT FROM v_source_digest THEN
    RAISE EXCEPTION 'Source digest changed' USING ERRCODE='PT409';
  END IF;

  SELECT * INTO v_existing FROM comind.cm_epistemic_event
  WHERE case_id=p_case_id AND prior_event_id=v_open;
  IF FOUND THEN
    IF v_existing.event_key IS DISTINCT FROM 'ger-006:operational-review:'||p_case_id::text
      OR v_existing.event_type IS DISTINCT FROM 'review_recorded'
      OR v_existing.actor_ref IS DISTINCT FROM 'auth-subject:'||v_subject::text
      OR v_existing.authority_ref IS NULL
      OR v_existing.event_payload->>'case_digest' IS DISTINCT FROM p_case_digest
      OR v_existing.event_payload->>'source_digest' IS DISTINCT FROM v_source_digest
      OR v_existing.event_payload->>'source_revision' IS DISTINCT FROM v_source_revision
      OR v_existing.event_digest::text IS DISTINCT FROM encode(sha256(convert_to(v_existing.event_payload::text,'UTF8')),'hex')
      OR (p_disposition IS NOT NULL AND v_existing.event_payload->>'disposition' IS DISTINCT FROM p_disposition) THEN
      RAISE EXCEPTION 'Review already changed' USING ERRCODE='PT409';
    END IF;
  ELSE
    IF v_case->>'reviewStatus' IS DISTINCT FROM 'awaiting_case_specific_review' THEN
      RAISE EXCEPTION 'Review already changed' USING ERRCODE='PT409';
    END IF;
    SELECT g.* INTO v_binding FROM comind.cm_ger006_operational_test_review_grant g
    JOIN comind.cm_ger006_operational_test_binding b USING (case_id, case_digest, reviewer_actor_id)
    WHERE g.case_id=p_case_id AND g.source_digest=v_source_digest FOR SHARE OF g, b;

    IF p_disposition IS NULL THEN
      RETURN jsonb_build_object('state', CASE WHEN v_binding.expires_at>clock_timestamp() THEN 'ready' ELSE 'held' END,
        'sourceDigest',v_source_digest,'sourceRevision',v_source_revision);
    END IF;

    v_now := clock_timestamp();
    IF v_binding.expires_at IS NULL OR v_binding.expires_at<=v_now THEN
      RAISE EXCEPTION 'Case not found' USING ERRCODE='42501';
    END IF;
    v_payload := jsonb_build_object('case_id',p_case_id,'case_digest',p_case_digest,'source_digest',v_source_digest,
      'source_revision',v_source_revision,'source_receipt_id',v_case->>'receiptId','opening_event_id',v_open,
      'reviewer_actor_id',v_binding.reviewer_actor_id,'disposition',p_disposition,'decided_at',v_now);

    INSERT INTO comind.cm_epistemic_event(event_key,case_id,prior_event_id,event_type,actor_ref,authority_ref,
        rationale,evidence_refs,source_refs,policy_version,recorded_at,event_digest,event_payload)
    VALUES('ger-006:operational-review:'||p_case_id::text,p_case_id,v_open,'review_recorded',
        'auth-subject:'||v_subject::text,v_binding.authority_ref,'Test reviewer attested to the operational evidence',
        jsonb_build_array(p_case_digest,v_source_digest),v_case->'evidence','ger-006-operational-review:1',v_now,
        encode(sha256(convert_to(v_payload::text,'UTF8')),'hex'),v_payload)
    RETURNING * INTO v_existing;
  END IF;

  RETURN jsonb_build_object('state','signed','sourceDigest',v_source_digest,'sourceRevision',v_source_revision,
    'receiptId',v_existing.event_id,'receiptDigest',v_existing.event_digest,
    'disposition',v_existing.event_payload->>'disposition','decidedAt',v_existing.recorded_at);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Review already changed' USING ERRCODE='PT409';
END;
$$;

REVOKE ALL ON FUNCTION public.operator_ger006_operational_test_review(uuid,text,text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.operator_ger006_operational_test_review(uuid,text,text,text) TO authenticated;
COMMIT;
