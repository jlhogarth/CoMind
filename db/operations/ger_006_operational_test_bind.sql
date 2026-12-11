-- Apply only in the verified CoMind Test project after installing the reader.
-- Supply the independently verified case_id, case_digest and reviewer_actor_id
-- as psql variables. Rebinding to a different case or reviewer fails closed.
BEGIN;
SELECT set_config('comind.ger006_case_id', :'case_id', true),
       set_config('comind.ger006_case_digest', :'case_digest', true),
       set_config('comind.ger006_reviewer_actor_id', :'reviewer_actor_id', true);

DO $bind$
DECLARE
  v_case uuid := current_setting('comind.ger006_case_id')::uuid;
  v_digest text := current_setting('comind.ger006_case_digest');
  v_actor uuid := current_setting('comind.ger006_reviewer_actor_id')::uuid;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM comind.cm_epistemic_case AS c
    WHERE c.case_id=v_case AND c.environment='test' AND c.data_classification='INTERNAL'
      AND c.policy_version='drb-004-lifecycle:1' AND c.retention_profile_key='ger-test'
      AND c.case_payload->'fixture'='false'::jsonb
      AND c.case_digest::text=v_digest
      AND encode(sha256(convert_to(c.case_payload::text,'UTF8')),'hex')=v_digest
      AND EXISTS (
        SELECT 1 FROM comind.cm_epistemic_event AS e
        WHERE e.case_id=c.case_id AND e.event_type='case_opened' AND e.prior_event_id IS NULL
          AND e.event_payload=c.case_payload AND e.event_digest=c.case_digest
      )
  ) OR NOT EXISTS (
    SELECT 1 FROM comind.cm_actor AS a
    JOIN comind.cm_agent_operations_operator AS o ON o.user_id::text=a.meta->>'cfr_test_auth_user_id'
    JOIN auth.users AS u ON u.id=o.user_id
    WHERE a.actor_id=v_actor AND a.kind='person' AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Verified operational case or existing Test reviewer is unavailable';
  END IF;

  INSERT INTO comind.cm_ger006_operational_test_binding(case_id,case_digest,reviewer_actor_id)
    VALUES(v_case,v_digest,v_actor) ON CONFLICT(singleton) DO NOTHING;

  IF NOT EXISTS (
    SELECT 1 FROM comind.cm_ger006_operational_test_binding
    WHERE singleton AND case_id=v_case AND case_digest=v_digest AND reviewer_actor_id=v_actor
  ) THEN
    RAISE EXCEPTION 'Existing reader binding differs from the authorized selection';
  END IF;
END
$bind$;
COMMIT;
