-- Apply only to the authorized CoMind Test project for CFR-002D.
BEGIN;
CREATE OR REPLACE FUNCTION public.operator_cfr_test_replay(p_conversation uuid, p_generation uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'generationId', g.generation_id, 'status', g.status,
    'receipts', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'generationId', e.generation_id,
        'localSequence', e.raw_payload->'local_sequence',
        'providerEventType', e.raw_payload->>'event_type',
        'providerSequenceNumber', e.raw_payload->'provider_sequence',
        'providerResponseId', e.raw_payload->>'response_id',
        'delta', CASE WHEN e.event_type = 'assistant_delta' THEN e.content_delta END
      ) ORDER BY e.sequence_no)
      FROM comind.cm_conversation_capture_event e
      WHERE e.conv_id=c.conv_id AND e.generation_id=g.generation_id AND e.source_system=g.provider
    ), '[]'::jsonb))
  FROM comind.cm_conversation c
  JOIN comind.cm_project p ON p.project_id=c.project_id
  JOIN comind.cm_actor a ON a.actor_id=c.owner_actor_id
  JOIN comind.cm_assistant_generation g ON g.conv_id=c.conv_id
  WHERE c.conv_id=p_conversation AND g.generation_id=p_generation
    AND p.slug='cfr-002d-hosted-test'
    AND c.source='cfr_002d_hosted_test'
    AND a.meta->>'cfr_test_auth_user_id'=auth.uid()::text
    AND g.provider='cfr_002d_synthetic_provider'
$$;
REVOKE ALL ON FUNCTION public.operator_cfr_test_replay(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.operator_cfr_test_replay(uuid, uuid) TO authenticated;
COMMIT;
