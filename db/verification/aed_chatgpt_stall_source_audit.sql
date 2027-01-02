-- Read-only inventory for the conversation-stall correlation. Do not return
-- account identifiers, chat contents, approval material, or credentials.
WITH available AS MATERIALIZED (
  SELECT w.work_key, w.status, w.metadata, p.project_key,
         comind_pm.resolve_lane_conversation_binding(w.work_key) AS binding
  FROM comind_pm.pm_work_items w JOIN comind_pm.pm_projects p ON p.id=w.project_id
  WHERE p.project_key='COMIND'
), bound AS (
  SELECT work_key, status, metadata, project_key FROM available
  WHERE binding->>'status'='active' AND binding->>'executionSurface'='chatgpt'
), evidence AS (
  SELECT b.work_key, b.project_key, b.status,
    count(t.event_id) FILTER (WHERE t.event_type='recovery') AS recovery_events,
    count(t.event_id) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='origin_request'
      AND t.event_type='human_update' AND t.source_system='chatgpt' AND t.actor_type='human'
      AND NULLIF(btrim(t.actor),'') IS NOT NULL AND NULLIF(btrim(t.source_ref),'') IS NOT NULL) AS typed_origin_requests,
    count(t.event_id) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='expected_progress') AS typed_deadlines,
    count(t.event_id) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='verified_progress') AS typed_progress,
    count(t.event_id) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='visible_thread_readback') AS typed_thread_reads,
    max(t.occurred_at) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='visible_thread_readback') AS latest_thread_read_at,
    max(t.occurred_at) FILTER (WHERE t.details #>> '{aedStallEvidence,kind}'='lane_readback') AS latest_lane_read_at,
    bool_or(b.metadata ?| ARRAY['expectedProgressBy','expected_progress_by']) AS legacy_deadline_field,
    max(t.occurred_at) AS newest_timeline_event_at
  FROM bound b LEFT JOIN comind_pm.v_runbook_timeline t USING (project_key, work_key)
  GROUP BY b.work_key, b.project_key, b.status
)
SELECT statement_timestamp() AS observed_at, e.*,
  CASE
    WHEN e.status IN ('done','closed','completed','cancelled') THEN 'terminal_lane'
    WHEN e.status IN ('waiting','blocked') THEN 'waiting_or_blocked_lane'
    WHEN e.typed_origin_requests=0 THEN 'origin_request_missing'
    WHEN e.typed_deadlines=0 THEN 'expected_progress_missing'
    WHEN e.typed_progress=0 THEN 'verified_progress_missing'
    WHEN e.latest_lane_read_at IS NULL OR
         e.latest_lane_read_at < statement_timestamp() - interval '15 minutes' THEN 'current_lane_readback_missing'
    WHEN e.latest_thread_read_at IS NULL OR
         e.latest_thread_read_at < statement_timestamp() - interval '15 minutes' THEN 'current_thread_readback_missing'
    ELSE 'run_exact_turn_correlator'
  END AS next_check,
  d.event_id AS dispatch_event_id, d.occurred_at AS dispatch_at,
  l.state AS lease_state, l.last_claimed_at, l.lease_expires_at,
  r.event_id AS return_receipt_id, r.return_status,
  CASE
    WHEN d.event_id IS NULL THEN 'no_authorized_dispatch_record'
    WHEN r.event_id IS NOT NULL THEN 'return_receipt_recorded'
    WHEN l.last_claimed_at IS NULL THEN 'worker_claim_missing'
    WHEN l.state='leased' AND l.lease_expires_at > statement_timestamp() THEN 'lease_current'
    ELSE 'claim_without_return_receipt'
  END AS return_trace
FROM evidence e
LEFT JOIN LATERAL (
  SELECT t.event_id, t.occurred_at
  FROM comind_pm.v_runbook_timeline t
  WHERE t.project_key=e.project_key AND t.work_key=e.work_key AND t.event_type='recovery'
    AND t.details @> '{"cbeDispatchAuthorized":true,"clearApproved":true,"recoveryOwnershipReleased":true,"controllerMayContinueImplementation":false}'
    AND t.details->>'authorityRef' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    AND t.details #>> '{handoff,workKey}'=e.work_key
  ORDER BY t.occurred_at DESC, t.event_id DESC LIMIT 1
) d ON true
LEFT JOIN comind.cm_foundry_work_lease l ON l.task_id=d.event_id
LEFT JOIN LATERAL (
  SELECT t.event_id, t.details->>'returnStatus' AS return_status
  FROM comind_pm.v_runbook_timeline t
  WHERE t.project_key=e.project_key AND t.work_key=e.work_key AND t.event_type='verification'
    AND t.source_ref='cbe-dispatch:' || d.event_id::text
    AND t.details->>'triggerEventId'=d.event_id::text
    AND t.details->>'returnStatus' IN ('RETURNED','RETURN_FAILED','RETURN_UNAVAILABLE')
  ORDER BY t.occurred_at DESC, t.event_id DESC LIMIT 1
) r ON true
ORDER BY e.work_key;
