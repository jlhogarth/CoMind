-- Apply only to the verified CoMind Test project. Bind the case and existing
-- reviewer separately. With no binding, every case lookup returns NULL.
BEGIN;

CREATE TABLE IF NOT EXISTS comind.cm_ger006_operational_test_binding (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  case_id uuid NOT NULL REFERENCES comind.cm_epistemic_case(case_id),
  case_digest text NOT NULL CHECK (case_digest ~ '^[a-f0-9]{64}$'),
  reviewer_actor_id uuid NOT NULL REFERENCES comind.cm_actor(actor_id)
);
ALTER TABLE comind.cm_ger006_operational_test_binding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE comind.cm_ger006_operational_test_binding FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.operator_ger006_operational_test_case(p_case_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$
  SELECT jsonb_build_object(
    'caseId', c.case_id,
    'openingEventId', e.event_id,
    'caseDigest', c.case_digest::text,
    'receiptId', c.case_payload->>'source_receipt_id',
    'scheduledFor', c.case_payload->>'due_at',
    'observedAt', c.case_payload->>'observed_at',
    'rollover', c.case_payload->>'rollover',
    'completedWork', c.case_payload->>'completed_work',
    'uncertainty', c.case_payload->>'uncertainty',
    'nextAction', c.case_payload->>'next_action',
    'evidence', c.source_refs,
    'reviewStatus', CASE
      WHEN c.authority_ref IS NULL
        AND c.case_payload->>'authority_state' = 'awaiting_case_specific_review'
        AND NOT EXISTS (
          SELECT 1 FROM comind.cm_epistemic_event AS successor
          WHERE successor.case_id=c.case_id AND successor.prior_event_id IS NOT NULL
        )
      THEN 'awaiting_case_specific_review'
      ELSE 'review_state_changed'
    END
  )
  FROM comind.cm_ger006_operational_test_binding AS b
  JOIN comind.cm_epistemic_case AS c ON c.case_id=b.case_id
  JOIN comind.cm_epistemic_event AS e ON e.case_id=c.case_id
    AND e.event_type='case_opened' AND e.prior_event_id IS NULL
  JOIN comind.cm_actor AS a ON a.actor_id=b.reviewer_actor_id AND a.kind='person'
  JOIN comind.cm_agent_operations_operator AS o ON o.user_id=auth.uid()
  JOIN auth.users AS u ON u.id=o.user_id
  WHERE b.singleton AND b.case_id=p_case_id
    AND c.environment='test' AND c.data_classification='INTERNAL'
    AND c.policy_version='drb-004-lifecycle:1' AND c.retention_profile_key='ger-test'
    AND c.case_payload->'fixture'='false'::jsonb
    AND c.case_payload->>'rollover'='blocked'
    AND c.case_key='ger-006:test:drb-receipt:'||(c.case_payload->>'source_receipt_id')
    AND c.subject_ref='drb-004:test:scheduler-receipt:'||(c.case_payload->>'source_receipt_id')
    AND c.case_digest::text=b.case_digest
    AND b.case_digest=encode(sha256(convert_to(c.case_payload::text,'UTF8')),'hex')
    AND e.event_digest=c.case_digest AND e.event_payload=c.case_payload
    AND e.source_refs=c.source_refs
    AND a.meta->>'cfr_test_auth_user_id'=o.user_id::text
    AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM auth.sessions AS s
      WHERE s.id::text=auth.jwt()->>'session_id' AND s.user_id=u.id
        AND (s.not_after IS NULL OR s.not_after>now())
    )
$$;

REVOKE ALL ON FUNCTION public.operator_ger006_operational_test_case(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.operator_ger006_operational_test_case(uuid) TO authenticated;

COMMIT;
