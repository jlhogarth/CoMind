import assert from 'node:assert/strict';
import { createNcapWorkloadClient } from './ncap-openai-workload-readiness.mjs';

const prompt = 'Reply with the word READY.';
const model = 'gpt-6-luna';
const proposal = process.env.NCAP_CANARY_PROPOSAL_ID;
const project = process.env.OPENAI_NCAP_TEST_PROJECT_ID;
let phase = 'runtime identity';
let app;
let closePool;
let providerRequests = 0;

try {
  const client = createNcapWorkloadClient(process.env, { canary: true });
  assert.match(proposal ?? '', /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);

  phase = 'Test database identity';
  const db = new URL(process.env.SUPABASE_SESSION_DATABASE_URL);
  assert.ok(['postgres:', 'postgresql:'].includes(db.protocol));
  assert.equal(db.hostname, 'aws-0-us-east-1.pooler.supabase.com');
  assert.equal(db.port, '5432');
  assert.equal(db.username, 'postgres.sbgfuanxiqepcoboxzcl');
  assert.equal(db.pathname, '/postgres');
  assert.ok(db.password);
  db.search = '?sslmode=verify-full';
  process.env.DATABASE_URL = db.href;
  process.env.ASSISTANT_PROVIDER = 'disabled';
  process.env.ASSISTANT_QUALITY_GATE = 'disabled';
  const { query, closePool: close } = await import('../dist/db.js');
  closePool = close;
  const { buildApp } = await import('../dist/app.js');
  const { GovernedOpenAIAssistantProvider } = await import('../dist/providers/governed-openai-assistant.js');
  const { CurrentRuntimeTestAtomicAdmission } = await import('../dist/providers/current-runtime-test-atomic-admission.js');

  async function readFunding() {
    const { rows } = await query(`
      SELECT b.conversation_id::text, s.api_organization_id
      FROM comind.cm_ncap_test_control s
      JOIN comind.cm_paid_api_access_proposal p USING (proposal_id)
      JOIN comind.cm_ncap_test_proposal_approver g USING (proposal_id)
      JOIN comind.cm_budget_authority_binding b USING (binding_id)
      JOIN public.comind_workflow_cost_envelopes e ON e.id=b.envelope_id
      JOIN comind.cm_foundry_authorization_decision d
        ON d.authorization_decision_id=s.authorization_decision_id
      JOIN comind.cm_foundry_authorization_request r
        ON r.authorization_request_id=d.authorization_request_id
      WHERE p.proposal_id=$1 AND s.api_project_id=$2 AND s.state='active'
        AND s.scope_kind='single' AND s.funding_kind='cash'
        AND s.max_request_usd=0.01 AND s.max_parallel=1
        AND s.starts_at <= clock_timestamp() AND s.expires_at > clock_timestamp()
        AND p.proposal_status='approved' AND p.model_or_service='gpt-6-luna'
        AND p.max_spend=0.01 AND p.max_requests=1 AND p.max_input_tokens=1000
        AND p.max_output_tokens=64 AND p.max_tool_calls=0 AND p.max_retries=0
        AND e.environment='test' AND e.currency='USD' AND e.hard_limit_amount=0.01
        AND e.status IN ('authorized','running')
        AND d.decision='approved' AND d.decided_by_actor_id=g.approver_actor_id
        AND r.environment='isolated' AND r.target_ref=p.proposal_id::text
        AND g.revoked_at IS NULL
        AND least(g.expires_at,d.effective_until,r.expires_at,p.approval_expires_at) > clock_timestamp()
        AND r.evidence_refs @> jsonb_build_array($3::text)`, [proposal, project, `github:commit:${process.env.GITHUB_SHA}`]);
    assert.equal(rows.length, 1, 'Exact, current cash and revision evidence is required');
    return rows[0];
  }

  phase = 'current funded proposal';
  const binding = await readFunding();
  const existing = await query('SELECT state FROM comind.cm_ncap_test_claim WHERE proposal_id=$1', [proposal]);
  assert.equal(existing.rows.length, 0, 'Existing claim requires recovery, never a renewed dispatch');
  const admission = new CurrentRuntimeTestAtomicAdmission(query, {
    proposalId: proposal, apiOrganizationId: binding.api_organization_id, apiProjectId: project,
  });
  const provider = new GovernedOpenAIAssistantProvider({
    queryFn: query,
    atomicAdmission: admission,
    fundingPreflight: { async checkFunding() { assert.deepEqual(await readFunding(), binding); } },
    inputTokenCounter: {
      name: 'ncap-fixed-synthetic-input-upper-bound',
      async countInputTokens(envelope) {
        assert.deepEqual(envelope.request.input, [{ role: 'user', content: prompt }]);
        return 1000;
      },
    },
    responses: {
      async create(request) {
        assert.equal(providerRequests, 0);
        assert.deepEqual(request.input, [{ role: 'user', content: prompt }]);
        assert.equal(request.max_output_tokens, 64);
        assert.equal(request.model, model);
        assert.equal(request.store, false);
        providerRequests += 1;
        const result = await client.responses.create({ ...request, service_tier: 'default' });
        assert.equal(result.status, 'completed');
        assert.ok(result.id && result.usage && result.output_text?.trim());
        assert.ok(result.usage.input_tokens <= 1000 && result.usage.output_tokens <= 64);
        return result;
      },
    },
  }, {
    model, processingMode: 'standard', executionRole: 'root', reasoningEffort: 'none',
    maxOutputTokens: 64, timeoutMs: 10000, maxRetries: 0,
  });

  phase = 'normal Chat route';
  app = await buildApp({
    assistantProvider: provider, assistantMaxHistoryMessages: 1, checkpointingEnabled: false,
  });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const endpoint = `${address}/api/conversations/${binding.conversation_id}/assistant-response`;
  const post = () => fetch(endpoint, { method: 'POST', signal: AbortSignal.timeout(30000) });
  const first = await post();
  assert.equal(first.status, 201);
  const message = await first.json();
  const replay = await post();
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).msg_id, message.msg_id);
  assert.equal(providerRequests, 1);

  phase = 'settlement and replay readback';
  const settle = () => query('SELECT * FROM comind.cm_ncap_recover_test_settlements($1::uuid, 1)', [proposal]);
  const recovered = await settle();
  assert.equal(recovered.rows.length, 1);
  assert.ok(recovered.rows[0].receipt_id);
  assert.equal((await settle()).rows.length, 0);
  const { rows } = await query(`
    SELECT c.execution_id, c.state, r.receipt_id, r.provider_event_id,
      r.request_count, r.retry_count, r.input_tokens, r.output_tokens, r.actual_cost
    FROM comind.cm_ncap_test_claim c
    JOIN comind.cm_api_cost_receipt r USING (execution_id)
    WHERE c.proposal_id=$1`, [proposal]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, 'reconciled');
  assert.equal(rows[0].receipt_id, recovered.rows[0].receipt_id);
  assert.ok(rows[0].provider_event_id);
  assert.equal(Number(rows[0].request_count), 1);
  assert.equal(Number(rows[0].retry_count), 0);
  assert.ok(Number(rows[0].actual_cost) > 0 && Number(rows[0].actual_cost) <= 0.01);
  console.log(JSON.stringify({
    proposal, messageId: message.msg_id, providerRequests, duplicateDispatches: 0, ...rows[0],
  }));
} catch (error) {
  // Database and transport exceptions may carry sensitive connection data.
  console.error(`NCAP stopped during ${phase}; provider dispatch attempts: ${providerRequests}; code: ${error?.code ?? 'verification_failed'}`);
  process.exitCode = 1;
} finally {
  await app?.close();
  await closePool?.();
}
