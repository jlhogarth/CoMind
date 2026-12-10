-- Bound the Test control by each independent authority deadline.
BEGIN;
CREATE OR REPLACE FUNCTION comind.cm_ncap_test_approver_is_eligible(
  p_proposal_id uuid, p_actor_id uuid, p_capability_id uuid, p_operation text, p_role text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_grant_expires_at timestamptz;
BEGIN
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

COMMIT;
