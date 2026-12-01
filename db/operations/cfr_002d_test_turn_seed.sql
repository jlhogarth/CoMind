-- Create an empty owned fixture separate from the accepted read-only replay case.
DO $$
DECLARE v_owner record;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cfr-test-turn-fixture',0));
  IF EXISTS (
    SELECT 1 FROM comind.cm_conversation
    WHERE source='cfr_002d_hosted_test' AND metadata->>'cfr_test_write'='enabled'
  ) THEN RETURN; END IF;
  SELECT c.owner_actor_id, c.project_id INTO STRICT v_owner
  FROM comind.cm_conversation c
  JOIN comind.cm_project p ON p.project_id=c.project_id AND p.slug::text='cfr-002d-hosted-test'
  JOIN comind.cm_actor a ON a.actor_id=c.owner_actor_id
  JOIN comind.cm_agent_operations_operator o ON o.user_id::text=a.meta->>'cfr_test_auth_user_id'
  JOIN auth.users u ON u.id=o.user_id
  WHERE c.source='cfr_002d_hosted_test';
  INSERT INTO comind.cm_conversation(project_id,owner_actor_id,source,title,metadata)
    VALUES (v_owner.project_id,v_owner.owner_actor_id,'cfr_002d_hosted_test','Synthetic chat turn',
      '{"cfr_test_write":"enabled"}'::jsonb);
END
$$;
