-- Registers eligibility only. No mirror, execution authority or funding is issued.
BEGIN;

INSERT INTO comind.cm_foundry_capability
  (capability_code, description, action, target_kind, max_authority, risk_class, cost_bearing, adapter)
VALUES ('ncap.test.conversations','Approve two bounded synthetic Conversations API turns',
  'admit','paid_api_proposal','C2','moderate',true,'ncap.test')
ON CONFLICT (capability_code) DO NOTHING;

-- The canonical server conversation UUID identifies the branch used by the
-- assistant route. Keep deleted mirrors as tombstones to prevent reassignment.
CREATE TABLE IF NOT EXISTS comind.cm_ncap_native_test_binding (
  conversation_id uuid PRIMARY KEY REFERENCES comind.cm_conversation(conv_id) ON DELETE RESTRICT,
  proposal_id uuid NOT NULL UNIQUE REFERENCES comind.cm_ncap_test_control(proposal_id) ON DELETE RESTRICT,
  provider_conversation_id text NOT NULL UNIQUE CHECK (provider_conversation_id ~ '^conv_[A-Za-z0-9_-]+$'),
  api_organization_id text NOT NULL CHECK (btrim(api_organization_id) <> ''),
  api_project_id text NOT NULL CHECK (btrim(api_project_id) <> ''),
  tenant_key text NOT NULL CHECK (btrim(tenant_key) <> ''),
  project_scope_key text NOT NULL CHECK (btrim(project_scope_key) <> ''),
  revision text NOT NULL CHECK (revision ~ '^[0-9a-f]{40}$'),
  credential_digest text NOT NULL CHECK (credential_digest ~ '^[0-9a-f]{64}$'),
  retention_approval_ref text NOT NULL CHECK (btrim(retention_approval_ref) <> ''),
  retention_expires_at timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('active', 'cleanup', 'deleted')),
  cleanup_approval_ref text CHECK (btrim(cleanup_approval_ref) <> ''),
  cleanup_expires_at timestamptz,
  cleanup_reader_digest text CHECK (cleanup_reader_digest ~ '^[0-9a-f]{64}$'),
  cleanup_item_ids text[],
  cleanup_items_verified_at timestamptz,
  cleanup_verified_at timestamptz,
  CHECK ((state = 'deleted') = (cleanup_verified_at IS NOT NULL)),
  CHECK (state = 'active' OR (cleanup_approval_ref IS NOT NULL AND cleanup_expires_at IS NOT NULL AND cleanup_reader_digest IS NOT NULL))
);
ALTER TABLE comind.cm_ncap_native_test_binding ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE comind.cm_ncap_native_test_binding FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION comind.cm_ncap_test_approver_is_eligible(
  p_proposal_id uuid, p_actor_id uuid, p_capability_id uuid, p_operation text, p_role text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_grant_expires_at timestamptz;
BEGIN
  -- A native proposal can never borrow the ordinary owner shortcut, and a
  -- native mirror can never be used via an older single-response capability.
  IF p_operation = 'responses.create.conversation' THEN
    PERFORM 1 FROM comind.cm_ncap_native_test_binding n
      JOIN comind.cm_ncap_test_control s USING (proposal_id)
      JOIN comind.cm_budget_authority_binding b ON b.binding_id = s.binding_id
      JOIN comind.cm_foundry_authorization_decision d
        ON d.authorization_decision_id = s.authorization_decision_id
      JOIN comind.cm_foundry_authorization_request r ON r.authorization_request_id = d.authorization_request_id
      WHERE n.proposal_id = p_proposal_id AND n.state = 'active'
        AND b.conversation_id = n.conversation_id
        AND n.api_organization_id = s.api_organization_id
        AND n.api_project_id = s.api_project_id
        AND s.state = 'active' AND r.status = 'approved'
        AND r.environment = 'isolated' AND r.target_kind = 'paid_api_proposal'
        AND r.target_ref = s.proposal_id::text
        AND r.evidence_refs @> jsonb_build_array('github:commit:' || n.revision, n.retention_approval_ref)
        AND s.expires_at <= n.retention_expires_at
        AND n.retention_expires_at > clock_timestamp()
      FOR SHARE OF n;
    IF NOT FOUND THEN RETURN false; END IF;
  ELSIF EXISTS (SELECT 1 FROM comind.cm_ncap_native_test_binding
    WHERE proposal_id = p_proposal_id) OR EXISTS (
      SELECT 1 FROM comind.cm_foundry_capability
      WHERE capability_id = p_capability_id AND capability_code = 'ncap.test.conversations'
    ) THEN
    RETURN false;
  ELSE
    -- Preserve existing owners and serialize an eligibility read with role changes.
    PERFORM 1
    FROM comind.cm_paid_api_access_proposal p
    JOIN comind.cm_project j ON j.project_id = p.project_id
    JOIN comind.cm_actor a ON a.org_id = j.org_id
    JOIN comind.cm_org_member m ON m.actor_id = a.actor_id AND m.org_id = j.org_id
    WHERE p.proposal_id = p_proposal_id AND a.actor_id = p_actor_id
      AND a.kind = 'person' AND m.role = 'owner'
    FOR SHARE OF m;
    IF FOUND THEN RETURN true; END IF;
  END IF;

  SELECT g.expires_at INTO v_grant_expires_at
  FROM comind.cm_ncap_test_proposal_approver g
  JOIN comind.cm_paid_api_access_proposal p ON p.proposal_id = g.proposal_id
  JOIN comind.cm_ncap_test_control s ON s.proposal_id = p.proposal_id
  JOIN comind.cm_project j ON j.project_id = p.project_id
  JOIN comind.cm_actor a ON a.actor_id = g.approver_actor_id AND a.org_id = j.org_id
  JOIN comind.cm_foundry_capability c ON c.capability_id = p_capability_id
  JOIN comind.cm_foundry_authorization_request r ON r.authorization_request_id = p.authorization_request_id
  JOIN comind.cm_foundry_authorization_decision d
    ON d.authorization_decision_id = p.authorization_decision_id
    AND d.authorization_request_id = r.authorization_request_id
    AND d.decided_by_actor_id = g.approver_actor_id
  JOIN comind.cm_budget_authority_binding b ON b.binding_id = s.binding_id AND b.project_id = j.project_id
  JOIN public.comind_workflow_cost_envelopes e ON e.id = b.envelope_id
  WHERE g.proposal_id = p_proposal_id AND g.approver_actor_id = p_actor_id
    AND a.kind = 'person' AND g.revoked_at IS NULL AND g.granted_at <= clock_timestamp()
    AND upper(j.project_code::text) = 'CINT' AND e.environment = 'test'
    AND b.execution_kind = 'conversation' AND b.conversation_id IS NOT NULL
    AND p_role = 'root' AND c.action = 'admit'
    AND c.target_kind = 'paid_api_proposal' AND c.max_authority = 'C2' AND c.cost_bearing
    AND r.authority_level = 'C2' AND r.capability_id = c.capability_id
    AND s.funding_kind = 'cash' AND s.max_parallel = 1
    AND p.currency = 'USD' AND e.currency = p.currency
    AND s.max_request_usd <= p.max_spend AND e.hard_limit_amount <= p.max_spend
    AND p.max_retries = 0 AND p.model_or_service = 'gpt-6-luna'
    AND (
      (p_operation = 'responses.create' AND c.capability_code = 'ncap.test.one_response'
        AND s.scope_kind = 'single' AND p.max_spend <= 0.01
        AND p.max_requests = 1 AND p.max_tool_calls = 0
        AND p.max_input_tokens BETWEEN 1 AND 1000
        AND p.max_output_tokens BETWEEN 1 AND 64
        AND p.max_total_tokens BETWEEN 2 AND 1064)
      OR
      (p_operation = 'responses.create.conversation' AND c.capability_code = 'ncap.test.conversations'
        AND c.adapter = 'ncap.test' AND s.scope_kind = 'group'
        AND p.max_requests = 2 AND p.max_tool_calls = 0
        AND p.max_input_tokens BETWEEN 1 AND 1000
        AND p.max_output_tokens = 64
        AND p.max_total_tokens BETWEEN 65 AND 1064
        AND p.max_spend <= 0.02 AND s.max_request_usd <= 0.01)
      OR
      (p_operation = 'agents.sessions.create' AND c.capability_code = 'ncap.test.memory_pair'
        AND c.adapter = 'ncap.test' AND s.scope_kind = 'group'
        AND p.max_requests = 2 AND p.max_tool_calls BETWEEN 1 AND 4
        AND p.max_input_tokens BETWEEN 1 AND 32768
        AND p.max_output_tokens BETWEEN 1 AND 2048
        AND p.max_total_tokens BETWEEN 2 AND 34816
        AND p.max_spend <= 1 AND s.max_request_usd <= 0.50)
    )
    AND s.authorization_decision_id = d.authorization_decision_id
    AND p.proposal_status = 'approved' AND d.decision = 'approved'
    AND s.expires_at <= g.expires_at
    AND s.expires_at <= p.approval_expires_at
    AND s.expires_at <= r.expires_at
    AND s.expires_at <= d.effective_until
    AND s.starts_at <= clock_timestamp() AND s.expires_at > clock_timestamp()
  FOR SHARE OF g;
  RETURN FOUND AND v_grant_expires_at > clock_timestamp();
END;
$$;

REVOKE ALL ON FUNCTION comind.cm_ncap_test_approver_is_eligible(uuid,uuid,uuid,text,text)
  FROM PUBLIC, anon, authenticated, service_role;


CREATE OR REPLACE FUNCTION comind.cm_ncap_read_native_test_binding(
  p_proposal uuid, p_binding uuid, p_conversation uuid, p_organization text,
  p_project text, p_revision text, p_credential_digest text
) RETURNS TABLE (
  provider_conversation_id text, tenant_key text, project_scope_key text,
  expires_at text, history jsonb, approved_input text
) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_mirror record;
        v_history jsonb;
        v_input text;
BEGIN
  SELECT n.*, s.expires_at, d.decided_by_actor_id, r.capability_id INTO v_mirror
  FROM comind.cm_ncap_native_test_binding n
  JOIN comind.cm_ncap_test_control s USING (proposal_id)
  JOIN comind.cm_budget_authority_binding b ON b.binding_id = s.binding_id
  JOIN comind.cm_paid_api_access_proposal p ON p.proposal_id = s.proposal_id AND p.project_id = b.project_id
  JOIN comind.cm_foundry_authorization_decision d
    ON d.authorization_decision_id = s.authorization_decision_id
  JOIN comind.cm_foundry_authorization_request r
    ON r.authorization_request_id = d.authorization_request_id AND r.project_id = p.project_id
  WHERE n.proposal_id = p_proposal AND s.binding_id = p_binding
    AND n.conversation_id = p_conversation AND b.conversation_id = p_conversation
    AND n.api_organization_id = p_organization AND n.api_project_id = p_project
    AND n.revision = p_revision AND n.credential_digest = p_credential_digest
    AND n.state = 'active' AND s.state = 'active'
    AND r.status = 'approved' AND r.environment = 'isolated'
    AND r.target_kind = 'paid_api_proposal' AND r.target_ref = p_proposal::text
    AND r.evidence_refs @> jsonb_build_array('github:commit:' || p_revision, n.retention_approval_ref);
  IF NOT FOUND OR NOT comind.cm_ncap_test_approver_is_eligible(
    p_proposal, v_mirror.decided_by_actor_id, v_mirror.capability_id,
    'responses.create.conversation', 'root'
  ) THEN RETURN; END IF;

  SELECT jsonb_agg(jsonb_build_object('role', m.role, 'content', m.content)
                   ORDER BY m.created_at, m.msg_id) INTO v_history
    FROM (SELECT role, content, created_at, msg_id FROM comind.cm_message
          WHERE conv_id = p_conversation ORDER BY created_at, msg_id LIMIT 4) m;
  IF jsonb_array_length(v_history) = 1 AND v_history -> 0 ->> 'role' = 'user' THEN
    v_input := 'Reply with the word READY.';
  ELSIF jsonb_array_length(v_history) = 3
    AND v_history -> 0 = '{"role":"user","content":"Reply with the word READY."}'::jsonb
    AND v_history -> 1 = '{"role":"assistant","content":"READY"}'::jsonb
    AND v_history -> 2 ->> 'role' = 'user' THEN
    v_input := 'Repeat your previous answer.';
  ELSE RETURN; END IF;
  IF v_history -> -1 ->> 'content' IS DISTINCT FROM v_input THEN RETURN; END IF;

  RETURN QUERY SELECT v_mirror.provider_conversation_id, v_mirror.tenant_key,
    v_mirror.project_scope_key, v_mirror.expires_at::text, v_history, v_input;
END;
$$;

REVOKE ALL ON FUNCTION comind.cm_ncap_read_native_test_binding(uuid,uuid,uuid,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_read_native_test_binding(uuid,uuid,uuid,text,text,text,text)
  TO service_role;


-- Renew only a still-current native lease and only within independently
-- approved ceilings. No epoch, proposal, approver or retention scope changes.
CREATE OR REPLACE FUNCTION comind.cm_ncap_renew_native_test_window(
  p_proposal uuid, p_binding uuid, p_conversation uuid, p_org text,
  p_project text, p_revision text, p_credential_digest text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_current timestamptz;
        v_next timestamptz;
BEGIN
  SELECT expires_at INTO v_current FROM comind.cm_ncap_test_control
    WHERE proposal_id = p_proposal AND binding_id = p_binding AND state = 'active' FOR UPDATE;
  IF NOT FOUND OR v_current <= clock_timestamp() OR NOT EXISTS (
    SELECT 1 FROM comind.cm_ncap_read_native_test_binding(
      p_proposal,p_binding,p_conversation,p_org,p_project,p_revision,p_credential_digest)
  ) THEN RETURN false; END IF;

  SELECT least(clock_timestamp() + interval '5 minutes', n.retention_expires_at,
               p.approval_expires_at, r.expires_at, d.effective_until, g.expires_at)
  INTO v_next
  FROM comind.cm_ncap_native_test_binding n
  JOIN comind.cm_paid_api_access_proposal p USING (proposal_id)
  JOIN comind.cm_foundry_authorization_decision d ON d.authorization_decision_id = p.authorization_decision_id
  JOIN comind.cm_foundry_authorization_request r ON r.authorization_request_id = d.authorization_request_id
  JOIN comind.cm_ncap_test_proposal_approver g
    ON g.proposal_id = p.proposal_id AND g.approver_actor_id = d.decided_by_actor_id
  WHERE n.proposal_id = p_proposal AND n.state = 'active' AND g.revoked_at IS NULL
  FOR SHARE OF n, p, d, r, g;
  IF NOT FOUND OR v_current <= clock_timestamp() THEN RETURN false; END IF;
  IF v_next > v_current THEN
    UPDATE comind.cm_ncap_test_control SET expires_at = v_next WHERE proposal_id = p_proposal;
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION comind.cm_ncap_renew_native_test_window(uuid,uuid,uuid,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_renew_native_test_window(uuid,uuid,uuid,text,text,text,text)
  TO service_role;

-- The operator must stop dispatch and attest the separate cleanup approval
-- before arming cleanup. Preserve the exact inventory across worker restarts.
CREATE OR REPLACE FUNCTION comind.cm_ncap_native_test_cleanup(
  p_conversation uuid, p_proposal uuid, p_org text, p_project text,
  p_credential_digest text, p_reader_digest text, p_approval text, p_action text, p_ids text[]
) RETURNS TABLE (provider_conversation_id text, item_ids text[], items_verified boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_mirror comind.cm_ncap_native_test_binding%ROWTYPE;
BEGIN
  -- Use the same scope -> claim/binding order as the existing NCAP coordinator.
  PERFORM 1 FROM comind.cm_ncap_test_control s
    WHERE s.proposal_id = p_proposal AND s.state IN ('paused','revoked') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Native dispatch must be stopped before cleanup'; END IF;

  SELECT n.* INTO v_mirror FROM comind.cm_ncap_native_test_binding n
    WHERE n.conversation_id = p_conversation AND n.proposal_id = p_proposal
      AND n.api_organization_id = p_org AND n.api_project_id = p_project
      AND n.credential_digest = p_credential_digest AND n.cleanup_approval_ref = p_approval
      AND n.cleanup_reader_digest = p_reader_digest AND p_reader_digest <> p_credential_digest
      AND n.cleanup_expires_at > clock_timestamp() AND n.state = 'cleanup'
      AND NOT EXISTS (SELECT 1 FROM comind.cm_ncap_test_claim c
        WHERE c.proposal_id = p_proposal AND c.state <> 'reconciled')
    FOR UPDATE OF n;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cleanup requires live approval and reconciled native claims'; END IF;

  IF p_action = 'inventory' THEN
    IF p_ids IS NULL OR cardinality(p_ids) > 100 OR EXISTS (
      SELECT 1 FROM unnest(p_ids) i WHERE i IS NULL OR i !~ '^[A-Za-z][A-Za-z0-9_-]+$'
    ) OR cardinality(p_ids) <> (SELECT count(DISTINCT i) FROM unnest(p_ids) i) THEN
      RAISE EXCEPTION 'Invalid native cleanup inventory';
    END IF;
    IF v_mirror.cleanup_item_ids IS NULL THEN
      UPDATE comind.cm_ncap_native_test_binding
        SET cleanup_item_ids = p_ids WHERE conversation_id = p_conversation;
      v_mirror.cleanup_item_ids := p_ids;
    ELSIF v_mirror.cleanup_item_ids IS DISTINCT FROM p_ids THEN
      RAISE EXCEPTION 'Native cleanup inventory is already sealed';
    END IF;
  ELSIF p_action IN ('items_verified', 'verified') THEN
    IF v_mirror.cleanup_item_ids IS NULL OR v_mirror.cleanup_item_ids IS DISTINCT FROM p_ids THEN
      RAISE EXCEPTION 'Cleanup receipt does not match sealed inventory';
    END IF;
    IF p_action = 'items_verified' THEN
      UPDATE comind.cm_ncap_native_test_binding
        SET cleanup_items_verified_at = clock_timestamp() WHERE conversation_id = p_conversation
        RETURNING cleanup_items_verified_at INTO v_mirror.cleanup_items_verified_at;
    ELSIF v_mirror.cleanup_items_verified_at IS NULL THEN
      RAISE EXCEPTION 'Item deletion readback must precede container deletion';
    ELSE
      UPDATE comind.cm_ncap_native_test_binding
        SET state = 'deleted', cleanup_verified_at = clock_timestamp()
        WHERE conversation_id = p_conversation;
    END IF;
  ELSIF p_action <> 'read' OR p_action IS NULL THEN
    RAISE EXCEPTION 'Unknown native cleanup action';
  END IF;
  RETURN QUERY SELECT v_mirror.provider_conversation_id, v_mirror.cleanup_item_ids,
    v_mirror.cleanup_items_verified_at IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION comind.cm_ncap_native_test_cleanup(uuid,uuid,text,text,text,text,text,text,text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION comind.cm_ncap_native_test_cleanup(uuid,uuid,text,text,text,text,text,text,text[])
  TO service_role;

COMMIT;
