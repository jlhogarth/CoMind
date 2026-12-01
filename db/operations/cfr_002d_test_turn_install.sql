-- Explicit installer for the approved CoMind Test project, issue #617.
BEGIN;
CREATE OR REPLACE FUNCTION public.operator_cfr_test_turn(
  p_conversation uuid, p_action text, p_generation uuid, p_input text, p_after integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_generation comind.cm_assistant_generation%ROWTYPE;
  v_provider constant text := 'cfr_002d_synthetic_provider';
  v_input text;
  v_message uuid;
  v_response_id text;
  v_count integer;
  v_contiguous boolean;
  v_text text;
  v_delta text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM comind.cm_conversation c
    JOIN comind.cm_project p ON p.project_id=c.project_id
    JOIN comind.cm_actor a ON a.actor_id=c.owner_actor_id
    WHERE c.conv_id=p_conversation AND p.slug::text='cfr-002d-hosted-test'
      AND c.source='cfr_002d_hosted_test' AND c.metadata->>'cfr_test_write'='enabled'
      AND a.meta->>'cfr_test_auth_user_id'=auth.uid()::text
      AND EXISTS (SELECT 1 FROM comind.cm_agent_operations_operator o WHERE o.user_id=auth.uid())
  ) THEN
    RETURN NULL;
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('read','start','advance') OR
     (p_action <> 'read' AND p_generation IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid Test turn request';
  END IF;

  IF p_action <> 'read' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cfr-test-turn:' || p_conversation::text, 0));
  END IF;

  SELECT g.* INTO v_generation
  FROM comind.cm_assistant_generation g
  WHERE g.conv_id=p_conversation AND g.provider=v_provider
    AND (p_generation IS NULL OR g.generation_id=p_generation)
  ORDER BY g.claimed_at DESC, g.generation_id DESC LIMIT 1;

  IF p_action='start' THEN
    v_input := pg_catalog.btrim(p_input);
    IF v_input IS NULL OR pg_catalog.char_length(v_input) NOT BETWEEN 1 AND 2000 THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid synthetic input';
    END IF;
    IF v_generation.generation_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM comind.cm_message WHERE msg_id=v_generation.user_msg_id AND content=v_input) THEN
        RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='Turn identity conflicts with saved input';
      END IF;
    ELSE
      IF EXISTS (SELECT 1 FROM comind.cm_assistant_generation WHERE conv_id=p_conversation AND status='active') THEN
        RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='A turn is still active';
      END IF;
      INSERT INTO comind.cm_message (conv_id,role,content)
        VALUES (p_conversation,'user',v_input) RETURNING msg_id INTO v_message;
      PERFORM comind.cm_record_conversation_capture_event(
        p_conv_id => p_conversation, p_event_type => 'user_message_observed', p_role => 'user',
        p_content_delta => v_input, p_msg_id => v_message, p_source_system => 'comind_server',
        p_source_event_ref => 'message:' || v_message::text || ':observed');
      INSERT INTO comind.cm_assistant_generation (generation_id,conv_id,user_msg_id,provider)
        VALUES (p_generation,p_conversation,v_message,v_provider) RETURNING * INTO v_generation;
      PERFORM comind.cm_record_conversation_capture_event(
        p_conv_id => p_conversation, p_event_type => 'assistant_generation_started', p_role => 'assistant',
        p_generation_id => p_generation, p_source_system => 'comind_server',
        p_source_event_ref => 'generation:' || p_generation::text || ':started');
    END IF;
  END IF;

  IF v_generation.generation_id IS NULL THEN
    IF p_action='read' AND p_generation IS NULL THEN
      RETURN pg_catalog.jsonb_build_object('conversationId',p_conversation, 'generationId',NULL, 'status','ready',
        'lastLocalSequence',0, 'input','', 'text','');
    END IF;
    RETURN NULL;
  END IF;
  SELECT content INTO STRICT v_input FROM comind.cm_message WHERE msg_id=v_generation.user_msg_id;

  SELECT pg_catalog.count(*)::integer,
         COALESCE(pg_catalog.bool_and((number = event->'local_sequence') IS TRUE),true),
         COALESCE(pg_catalog.string_agg(delta,'' ORDER BY seq), '')
  INTO v_count, v_contiguous, v_text
  FROM (
    SELECT pg_catalog.to_jsonb(pg_catalog.row_number() OVER (ORDER BY sequence_no)) AS number,
           raw_payload AS event, sequence_no AS seq,
           CASE WHEN event_type='assistant_delta' THEN content_delta END AS delta
    FROM comind.cm_conversation_capture_event
    WHERE generation_id=v_generation.generation_id AND conv_id=p_conversation AND source_system=v_provider
  ) capture;
  IF NOT v_contiguous OR v_count>4 OR
     (v_generation.status='active' AND v_count>3) OR
     (v_generation.status='completed' AND v_count<>4) THEN
    RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='The saved response sequence is incomplete';
  END IF;

  IF p_action='advance' THEN
    IF p_after IS NULL OR p_after<0 THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Invalid acknowledgement';
    END IF;
    IF p_after>v_count OR v_generation.status NOT IN ('active','completed') THEN
      RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='The saved response cannot be advanced';
    END IF;
    IF p_after=v_count AND v_generation.status='active' THEN
      v_count := v_count+1;
      v_response_id := 'fixture-' || v_generation.generation_id::text;
      IF v_count<=3 THEN
        v_delta := (ARRAY[
          'CoMind saved your message before producing this synthetic response. ',
          'The first two response events are durable and can be replayed after interruption. ',
          'The same generation recovered from its saved sequence and released the remaining response.'
        ])[v_count];
        PERFORM comind.cm_record_conversation_capture_event(
          p_conv_id => p_conversation, p_event_type => 'assistant_delta', p_role => 'assistant',
          p_content_delta => v_delta, p_generation_id => v_generation.generation_id,
          p_source_system => v_provider, p_source_event_ref => 'provider:' || v_response_id || ':direct:' || v_count,
          p_raw_payload => pg_catalog.jsonb_build_object('local_sequence',v_count, 'provider_sequence',v_count,
            'response_id',v_response_id, 'event_type','response.output_text.delta'));
        v_text := v_text || v_delta;
      ELSE
        INSERT INTO comind.cm_message (conv_id,role,content,meta)
          VALUES (p_conversation,'assistant',v_text,
            pg_catalog.jsonb_build_object('generation_id',v_generation.generation_id,'provider',v_provider))
          RETURNING msg_id INTO v_message;
        UPDATE comind.cm_assistant_generation
          SET status='completed', assistant_msg_id=v_message, completed_at=pg_catalog.now(), last_activity_at=pg_catalog.now()
          WHERE generation_id=v_generation.generation_id AND claim_token=v_generation.claim_token AND status='active'
          RETURNING * INTO STRICT v_generation;
        PERFORM comind.cm_record_conversation_capture_event(
          p_conv_id => p_conversation, p_event_type => 'assistant_generation_completed', p_role => 'assistant',
          p_content_delta => v_text, p_generation_id => v_generation.generation_id, p_msg_id => v_message,
          p_source_system => v_provider, p_source_event_ref => 'provider:' || v_response_id || ':direct:' || v_count,
          p_raw_payload => pg_catalog.jsonb_build_object('local_sequence',v_count, 'provider_sequence',v_count,
            'response_id',v_response_id, 'event_type','response.completed'));
      END IF;
    END IF;
  END IF;
  RETURN pg_catalog.jsonb_build_object('conversationId',p_conversation,'generationId',v_generation.generation_id,
    'status',v_generation.status,'lastLocalSequence',v_count,'input',v_input,'text',v_text);
END
$$;
REVOKE ALL ON FUNCTION public.operator_cfr_test_turn(uuid,text,uuid,text,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.operator_cfr_test_turn(uuid,text,uuid,text,integer) TO authenticated;
COMMIT;
