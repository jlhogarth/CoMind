-- Private read only. The agenda/controller and observer must produce the
-- typed evidence independently. Old summaries never become evidence by guessing.
WITH work AS MATERIALIZED (
  SELECT w.work_key, w.status, p.project_key, comind_pm.resolve_lane_conversation_binding(w.work_key) AS binding
  FROM comind_pm.pm_work_items w JOIN comind_pm.pm_projects p ON p.id=w.project_id WHERE w.work_key=$1
), evidence AS MATERIALIZED (
  SELECT t.event_id,t.occurred_at,t.source_ref,t.event_type,t.source_system,t.actor_type,t.actor,
         t.details #>> '{aedStallEvidence,kind}' AS kind,
         t.details #> '{aedStallEvidence,data}' AS data
  FROM comind_pm.v_runbook_timeline t JOIN work w USING (project_key,work_key)
  WHERE NULLIF(btrim(t.source_ref),'') IS NOT NULL AND t.details ? 'aedStallEvidence'
), latest_state AS (
  SELECT * FROM evidence WHERE kind='lane_readback' ORDER BY occurred_at DESC,event_id DESC LIMIT 1
), expected AS (
  SELECT * FROM evidence WHERE kind='expected_progress' ORDER BY occurred_at DESC,event_id DESC LIMIT 1
), origin_request AS (
  SELECT r.* FROM evidence r JOIN expected e ON r.event_id::text=e.data->>'originRequestEventId'
  WHERE r.kind='origin_request' AND r.event_type='human_update' AND r.source_system='chatgpt'
    AND r.actor_type='human' AND NULLIF(btrim(r.actor),'') IS NOT NULL
), progress AS (
  SELECT data || jsonb_build_object('id',event_id,'at',occurred_at,'sourceRef',source_ref) AS item, occurred_at
  FROM evidence WHERE kind='verified_progress' ORDER BY occurred_at DESC,event_id DESC LIMIT 200
), observed AS (
  SELECT data || jsonb_build_object('observationId',event_id,'observedAt',occurred_at,'sourceRef',source_ref) AS item, occurred_at
  FROM evidence WHERE kind='visible_thread_readback' ORDER BY occurred_at DESC,event_id DESC LIMIT 20
)
SELECT jsonb_build_object(
  'lane', (SELECT s.data || jsonb_build_object('workKey',w.work_key,'status',w.status,
     'observedAt',s.occurred_at,'sourceRef',s.source_ref,
     'events',coalesce((SELECT jsonb_agg(item ORDER BY occurred_at DESC) FROM progress),'[]'::jsonb))
    FROM latest_state s CROSS JOIN work w),
  'binding', (SELECT jsonb_build_object('workKey',w.work_key,'status','active','executionSurface','chatgpt',
      'bindingEventId',w.binding->>'bindingEventId','externalConversationId',w.binding->>'externalConversationId',
      'registeredConversationUrl',w.binding->>'registeredConversationUrl')
    FROM work w WHERE w.binding->>'status'='active' AND w.binding->>'executionSurface'='chatgpt'),
  'checkpoint', (SELECT e.data || jsonb_build_object('eventId',e.event_id,'sourceRef',e.source_ref,'recordedAt',e.occurred_at)
    FROM expected e),
  'originRequest', (SELECT r.data || jsonb_build_object('eventId',r.event_id,'sourceRef',r.source_ref,
      'originatorRef',r.actor,'source',r.source_system,'capturedAt',r.occurred_at) FROM origin_request r),
  'observations', coalesce((SELECT jsonb_agg(item ORDER BY occurred_at DESC) FROM observed),'[]'::jsonb)
) AS snapshot FROM work;
