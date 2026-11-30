-- Read-only inventory for the conversation-stall correlation. Do not return
-- account identifiers, chat contents, approval material, or credentials.
WITH available AS MATERIALIZED (
  SELECT w.work_key, w.status, w.metadata,
         comind_pm.resolve_lane_conversation_binding(w.work_key) AS binding
  FROM comind_pm.pm_work_items w
), bound AS (
  SELECT work_key, status, metadata FROM available
  WHERE binding->>'status'='active' AND binding->>'executionSurface'='chatgpt'
), evidence AS (
  SELECT b.work_key, b.status,
    count(t.event_id) FILTER (WHERE t.event_type='recovery') AS recovery_events,
    count(t.event_id) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='origin_request'
      AND t.event_type='human_update' AND t.source_system='chatgpt' AND t.actor_type='human'
      AND NULLIF(btrim(t.actor),'') IS NOT NULL AND NULLIF(btrim(t.source_ref),'') IS NOT NULL) AS typed_origin_requests,
    count(t.event_id) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='expected_progress') AS typed_deadlines,
    count(t.event_id) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='verified_progress') AS typed_progress,
    count(t.event_id) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='visible_thread_readback') AS typed_thread_reads,
    bool_or(b.metadata ?| ARRAY['expectedProgressBy','expected_progress_by']) AS legacy_deadline_field,
    max(t.occurred_at) AS newest_timeline_event_at
  FROM bound b LEFT JOIN comind_pm.v_runbook_timeline t USING (work_key)
  GROUP BY b.work_key, b.status
)
SELECT clock_timestamp() AS observed_at, * FROM evidence ORDER BY work_key;
