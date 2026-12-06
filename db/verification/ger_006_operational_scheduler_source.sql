-- GER-006 read-only intake. Supply receipt_id and due_slot as psql variables.
-- Success is exactly one row. An empty result holds the review.
-- Run only via an authorized CoMind Test connection.
WITH bound_receipts AS (
  SELECT receipt.id, receipt.details
  FROM comind_drb_test.runbook_binding AS binding
  CROSS JOIN LATERAL comind_drb_test.scheduler_receipt(
    binding.volume_id, :'due_slot'::timestamptz
  ) AS receipt
),
single_receipt AS (
  SELECT id, details
  FROM bound_receipts
  WHERE id = :'receipt_id'::uuid
    AND (SELECT count(*) FROM bound_receipts) = 1
),
source AS (
  SELECT
    receipt.id AS receipt_id,
    receipt.details->>'scheduledFor' AS scheduled_for,
    receipt.details->>'checkedAt' AS observed_at,
    (receipt.details->>'policyVersion')::integer AS policy_version,
    receipt.details->>'size' AS size_class,
    receipt.details->>'rollover' AS rollover
  FROM single_receipt AS receipt
  JOIN comind_pm.pm_events AS event ON event.id = receipt.id
  WHERE event.actor = 'DRB-004'
    AND event.event_type = 'verification'
    AND event.source_system = 'supabase'
    AND event.details = receipt.details
    AND receipt.details->'policyVersion' = '1'::jsonb
    AND receipt.details->>'size' IN ('below_review', 'review', 'escalation')
    AND receipt.details->>'rollover' = 'blocked'
    AND (receipt.details->>'scheduledFor')::timestamptz = :'due_slot'::timestamptz
    AND (receipt.details->>'checkedAt')::timestamptz >= :'due_slot'::timestamptz
)
SELECT source.*, encode(sha256(convert_to(to_jsonb(source)::text, 'UTF8')), 'hex')
  AS source_projection_sha256
FROM source;
