BEGIN;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'comind_conversation_manager_worker') THEN
    CREATE ROLE comind_conversation_manager_worker NOLOGIN NOINHERIT NOSUPERUSER
      NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
  END IF;
END
$roles$;

CREATE SCHEMA IF NOT EXISTS comind_manager_test;
REVOKE ALL ON SCHEMA comind_manager_test FROM PUBLIC;
GRANT USAGE ON SCHEMA comind_manager_test TO comind_conversation_manager_worker;

-- Only the Test operator can enroll sessions or increase their exposure.
CREATE TABLE IF NOT EXISTS comind_manager_test.enrollment (
  session_id text PRIMARY KEY CHECK (session_id ~ '^sess_[a-zA-Z0-9_-]+$'),
  agent_id text NOT NULL CHECK (agent_id ~ '^agent_[a-zA-Z0-9_-]+$'),
  expires_at timestamptz NOT NULL,
  max_results integer NOT NULL CHECK (max_results BETWEEN 1 AND 6),
  enabled boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS comind_manager_test.function_receipt (
  session_id text NOT NULL REFERENCES comind_manager_test.enrollment,
  turn_id text NOT NULL,
  call_id text NOT NULL,
  tool_name text NOT NULL,
  request_digest text NOT NULL CHECK (request_digest ~ '^[a-f0-9]{64}$'),
  result jsonb NOT NULL,
  delivery_state text NOT NULL DEFAULT 'pending'
    CHECK (delivery_state IN ('pending', 'submitted', 'cleared_without_receipt')),
  submission_attempts integer NOT NULL DEFAULT 0 CHECK (submission_attempts BETWEEN 0 AND 2),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, turn_id, call_id)
);

CREATE TABLE IF NOT EXISTS comind_manager_test.coverage_snapshot (
  source text PRIMARY KEY CHECK (source = 'aed_test'),
  observed_at timestamptz NOT NULL,
  evidence jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS comind_manager_test.monitor_gap (
  session_id text NOT NULL,
  turn_id text NOT NULL,
  call_id text NOT NULL,
  source text NOT NULL CHECK (source = 'aed_test'),
  observed_at timestamptz NOT NULL,
  finding text NOT NULL CHECK (finding IN ('no_events_observed','event_evidence_aging','live_execution_unverified')),
  PRIMARY KEY (session_id, turn_id, call_id),
  FOREIGN KEY (session_id, turn_id, call_id) REFERENCES comind_manager_test.function_receipt
);

ALTER TABLE comind_manager_test.enrollment ENABLE ROW LEVEL SECURITY;
ALTER TABLE comind_manager_test.function_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE comind_manager_test.coverage_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE comind_manager_test.monitor_gap ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS enrolled ON comind_manager_test.enrollment;
CREATE POLICY enrolled ON comind_manager_test.enrollment FOR SELECT TO comind_conversation_manager_worker
  USING (enabled AND expires_at > clock_timestamp()
    AND agent_id = 'agent_6b150198499c8191898a85340796a8fe');

DROP POLICY IF EXISTS receipt_scope ON comind_manager_test.function_receipt;
CREATE POLICY receipt_scope ON comind_manager_test.function_receipt TO comind_conversation_manager_worker
  USING (EXISTS (SELECT 1 FROM comind_manager_test.enrollment e WHERE e.session_id = function_receipt.session_id))
  WITH CHECK (EXISTS (SELECT 1 FROM comind_manager_test.enrollment e WHERE e.session_id = function_receipt.session_id));

DROP POLICY IF EXISTS snapshot_scope ON comind_manager_test.coverage_snapshot;
CREATE POLICY snapshot_scope ON comind_manager_test.coverage_snapshot TO comind_conversation_manager_worker
  USING (source = 'aed_test') WITH CHECK (source = 'aed_test');

DROP POLICY IF EXISTS gap_scope ON comind_manager_test.monitor_gap;
CREATE POLICY gap_scope ON comind_manager_test.monitor_gap FOR INSERT TO comind_conversation_manager_worker
  WITH CHECK (EXISTS (
    SELECT 1 FROM comind_manager_test.function_receipt r
    WHERE (r.session_id, r.turn_id, r.call_id) = (monitor_gap.session_id, monitor_gap.turn_id, monitor_gap.call_id)
      AND r.tool_name = 'record_monitor_gap'
  ));

REVOKE ALL ON ALL TABLES IN SCHEMA comind_manager_test FROM PUBLIC, anon, authenticated;
GRANT SELECT ON comind_manager_test.enrollment TO comind_conversation_manager_worker;
GRANT SELECT, INSERT ON comind_manager_test.function_receipt TO comind_conversation_manager_worker;
GRANT UPDATE (delivery_state, submission_attempts) ON comind_manager_test.function_receipt TO comind_conversation_manager_worker;
GRANT SELECT, INSERT, UPDATE ON comind_manager_test.coverage_snapshot TO comind_conversation_manager_worker;
GRANT INSERT ON comind_manager_test.monitor_gap TO comind_conversation_manager_worker;
COMMIT;
