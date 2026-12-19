import type { QueryFunction } from '../db.js';
import type { GovernedProviderFundingPreflight } from './governed-provider-execution.js';
import type { OpenAIResponseCreateRequest } from './openai-execution.js';
import { DeterministicProviderInputTokenCounter } from './provider-execution-envelope.js';
import { CurrentRuntimeTestAtomicAdmission } from './current-runtime-test-atomic-admission.js';

interface TestScope {
  readonly proposalId: string;
  readonly bindingId: string;
  readonly conversationId: string;
  readonly apiOrganizationId: string;
  readonly apiProjectId: string;
  readonly revision: string;
}

// This is a read guard. Reservation and the final dispatch fence still belong
// to the atomic coordinator. Re-read on both sides of the reservation.
export function bindSingleTest(query: QueryFunction, scope: TestScope) {
  const fundingPreflight: GovernedProviderFundingPreflight = {
    async checkFunding(envelope) {
      if (envelope.provider !== 'openai' || envelope.requested_model !== 'gpt-6-luna' ||
          envelope.execution_role !== 'root' || envelope.processing_mode !== 'standard' ||
          envelope.attempt_number !== 1 || envelope.max_retries !== 0) {
        throw new Error('Outside single Test authority');
      }
      const { rows } = await query<{ eligible: boolean }>(`
        SELECT comind.cm_ncap_test_approver_is_eligible(
          p.proposal_id,d.decided_by_actor_id,r.capability_id,'responses.create','root'
        ) AS eligible
        FROM comind.cm_ncap_test_control s
        JOIN comind.cm_paid_api_access_proposal p USING (proposal_id)
        JOIN comind.cm_budget_authority_binding b ON b.binding_id=s.binding_id AND b.project_id=p.project_id
        JOIN public.comind_workflow_cost_envelopes e ON e.id=b.envelope_id
        JOIN comind.cm_foundry_authorization_request r
          ON r.authorization_request_id=p.authorization_request_id AND r.project_id=p.project_id
        JOIN comind.cm_foundry_authorization_decision d
          ON d.authorization_decision_id=p.authorization_decision_id
          AND d.authorization_request_id=r.authorization_request_id
        JOIN comind.cm_foundry_capability c ON c.capability_id=r.capability_id
        JOIN comind.cm_ncap_test_proposal_approver g
          ON g.proposal_id=p.proposal_id AND g.approver_actor_id=d.decided_by_actor_id
        WHERE s.proposal_id=$1::uuid AND s.binding_id=$2::uuid AND b.conversation_id=$3::uuid
          AND s.api_organization_id=$4 AND s.api_project_id=$5
          AND r.evidence_refs @> jsonb_build_array($6::text)
          AND b.execution_kind='conversation' AND s.state='active' AND s.scope_kind='single'
          AND s.funding_kind='cash' AND s.max_parallel=1 AND s.max_request_usd=0.01
          AND s.starts_at<=clock_timestamp() AND s.expires_at>clock_timestamp()
          AND s.authorization_decision_id=d.authorization_decision_id
          AND e.environment='test' AND e.currency='USD' AND e.hard_limit_amount=0.01
          AND e.status IN ('authorized','running') AND e.actual_cost=0
          AND p.proposal_status='approved' AND p.currency='USD' AND p.model_or_service='gpt-6-luna'
          AND p.max_requests=1 AND p.max_spend=0.01 AND p.max_retries=0 AND p.max_tool_calls=0
          AND p.max_input_tokens=1000 AND p.max_output_tokens=64 AND p.max_total_tokens=1064
          AND r.environment='isolated' AND r.status='approved' AND r.authority_level='C2'
          AND r.target_kind='paid_api_proposal' AND r.target_ref=p.proposal_id::text
          AND c.capability_code='ncap.test.one_response' AND d.decision='approved'
          AND g.revoked_at IS NULL AND g.granted_at<=clock_timestamp()
          AND s.expires_at<=g.expires_at AND s.expires_at<=d.effective_until
          AND s.expires_at<=r.expires_at AND s.expires_at<=p.approval_expires_at`,
        [scope.proposalId, scope.bindingId, scope.conversationId, scope.apiOrganizationId,
          scope.apiProjectId, 'github:commit:' + scope.revision]);
      if (rows.length !== 1 || rows[0].eligible !== true) {
        throw new Error('Single Test funding is unavailable or no longer authorized');
      }
    },
  };
  return {
    fundingPreflight,
    atomicAdmission: new CurrentRuntimeTestAtomicAdmission(query, scope),
    testScope: scope,
  };
}

// Reserve the full signed input allowance for the one fixed Test message.
// No token-count API call is authorized, and no other history may leave Test.
export const singleTestCounter = new DeterministicProviderInputTokenCounter<OpenAIResponseCreateRequest>(
  ({ request }) => {
    if (request.input.length !== 1 || request.input[0].role !== 'user' ||
        request.input[0].content !== 'Reply with the word READY.' ||
        request.store !== false || request.max_output_tokens !== 64) {
      throw new Error('Request is outside the bounded Test prompt');
    }
    return 1000;
  }, 'ncap-fixed-synthetic-input-upper-bound'
);
