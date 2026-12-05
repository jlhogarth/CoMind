-- Run in the bound Test project after independent readback of its sole approved operator.
-- The fixture is synthetic. Repeated execution preserves the original durable rows.
DO $$
DECLARE
  owner_id uuid;
  fixture_project uuid;
  fixture_actor uuid;
  fixture_conversation uuid;
  fixture_message uuid;
  fixture_generation uuid;
BEGIN
  IF (SELECT count(*) FROM comind.cm_agent_operations_operator o JOIN auth.users u ON u.id=o.user_id) <> 1 THEN
    RAISE EXCEPTION 'The approved Test operator is ambiguous';
  END IF;
  SELECT o.user_id INTO STRICT owner_id
    FROM comind.cm_agent_operations_operator o JOIN auth.users u ON u.id=o.user_id;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('cfr-002d-hosted-test'));
  IF EXISTS (SELECT 1 FROM comind.cm_conversation WHERE source='cfr_002d_hosted_test') THEN
    RETURN;
  END IF;
  INSERT INTO comind.cm_project(title,slug) VALUES ('CFR-002D hosted recovery Test','cfr-002d-hosted-test')
    RETURNING project_id INTO fixture_project;
  INSERT INTO comind.cm_actor(kind,meta)
    VALUES ('person',jsonb_build_object('cfr_test_auth_user_id',owner_id))
    RETURNING actor_id INTO fixture_actor;
  INSERT INTO comind.cm_conversation(project_id,owner_actor_id,source,title)
    VALUES (fixture_project,fixture_actor,'cfr_002d_hosted_test','Synthetic saved response')
    RETURNING conv_id INTO fixture_conversation;
  INSERT INTO comind.cm_message(conv_id,role,content)
    VALUES (fixture_conversation,'user','Recover the saved synthetic response.')
    RETURNING msg_id INTO fixture_message;
  INSERT INTO comind.cm_assistant_generation(conv_id,user_msg_id,provider)
    VALUES (fixture_conversation,fixture_message,'cfr_002d_synthetic_provider')
    RETURNING generation_id INTO fixture_generation;
  FOR i IN 1..3 LOOP
    PERFORM comind.cm_record_conversation_capture_event(
      p_conv_id => fixture_conversation, p_event_type => 'assistant_delta', p_role => 'assistant',
      p_content_delta => (ARRAY['The Test conversation saved its first response event.',
        'The reader recovered this event from durable storage.',
        'The same generation and acknowledgement cursor survived replay.'])[i],
      p_generation_id => fixture_generation, p_source_system => 'cfr_002d_synthetic_provider',
      p_source_event_ref => 'provider:fixture-' || fixture_generation::text || ':direct:' || i,
      p_raw_payload => jsonb_build_object('local_sequence',i,'provider_sequence',i,
        'response_id','fixture-' || fixture_generation::text,'event_type','response.output_text.delta'));
  END LOOP;
END $$;
