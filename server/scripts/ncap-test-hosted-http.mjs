import assert from 'node:assert/strict';
import { execFile as execFileCallback } from 'node:child_process';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { openAIRulebookInput } from '../test/support/rulebook-execution-preflight.mjs';

const databaseUrl = new URL(process.env.DATABASE_URL);
assert.ok(['postgres:', 'postgresql:'].includes(databaseUrl.protocol));
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname));
assert.equal(databaseUrl.pathname, '/comind_ci');
process.env.ASSISTANT_PROVIDER = 'disabled';

const { buildApp } = await import('../dist/app.js');
const { closePool, query } = await import('../dist/db.js');
const { CurrentRuntimeTestAtomicAdmission } = await import('../dist/providers/current-runtime-test-atomic-admission.js');
const { buildOpenAIProviderExecutionEnvelope, executeGovernedOpenAIProviderExecutionEnvelope } =
  await import('../dist/providers/openai-execution.js');
const { openAIProviderSuccessMetadata } = await import('../dist/providers/openai.js');
const execFile = promisify(execFileCallback);

const fixture = (await query(`SELECT f.proposal_id,b.conversation_id,c.api_organization_id,c.api_project_id,
    p.model_or_service
  FROM public.ncap_ci_fixture f JOIN comind.cm_ncap_test_control c USING (proposal_id)
  JOIN comind.cm_budget_authority_binding b USING (binding_id)
  JOIN comind.cm_paid_api_access_proposal p ON p.proposal_id=f.proposal_id
  WHERE f.name='hosted-http'`)).rows;
assert.equal(fixture.length, 1);
const scope = fixture[0];
const admission = new CurrentRuntimeTestAtomicAdmission(query, {
  proposalId: scope.proposal_id,
  apiOrganizationId: scope.api_organization_id,
  apiProjectId: scope.api_project_id,
});
const answer = 'Synthetic NCAP hosted response';
const prompt = 'Produce one synthetic NCAP response.';
let fundingChecks = 0;
let fixtureCalls = 0;
let app;
try {
  await query(`INSERT INTO comind.cm_message (conv_id,role,content) VALUES ($1,'user',$2)`,
    [scope.conversation_id, prompt]);
  app = await buildApp({
    closePool: async () => {},
    checkpointingEnabled: false,
    assistantProvider: {
      name: 'ncap-hosted-synthetic-transport',
      async generateResponse(request) {
        assert.equal(request.conversationId, scope.conversation_id);
        const envelope = buildOpenAIProviderExecutionEnvelope(request, {
          model: scope.model_or_service, processingMode: 'standard', executionRole: 'root',
          reasoningEffort: 'none', maxOutputTokens: 64, timeoutMs: 1000, maxRetries: 0,
        });
        const { response, receipt } = await executeGovernedOpenAIProviderExecutionEnvelope({
          async create(input) {
            fixtureCalls += 1;
            assert.deepEqual(input.input, [{ role: 'user', content: prompt }]);
            assert.equal(input.max_output_tokens, 64);
            return {
              id: 'resp-synthetic-ncap-hosted-http', model: scope.model_or_service, status: 'completed',
              output_text: answer, usage: { input_tokens: 20, output_tokens: 8, total_tokens: 28 },
            };
          },
        }, envelope, { name: 'ncap-hosted-fixed-counter', async countInputTokens() { return 20; } },
        undefined, undefined, openAIRulebookInput(), {
          async checkFunding(requestEnvelope) {
            assert.equal(requestEnvelope.fingerprint, envelope.fingerprint);
            fundingChecks += 1;
          },
        }, admission);
        return { content: answer, metadata: openAIProviderSuccessMetadata(response, envelope, 0, receipt) };
      },
    },
  });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const endpoint = `${address}/api/conversations/${scope.conversation_id}/assistant-response`;
  const post = () => fetch(endpoint, { method: 'POST', signal: AbortSignal.timeout(10000) });
  const first = await post();
  assert.equal(first.status, 201);
  const message = await first.json();
  assert.equal(message.content, answer);
  const replay = await post();
  assert.equal(replay.status, 200);
  assert.equal((await replay.json()).msg_id, message.msg_id);
  assert.deepEqual([fundingChecks, fixtureCalls], [2, 1]);
  await app.close();
  app = undefined;

  await new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port: Number(new URL(address).port) });
    socket.setTimeout(3000, () => socket.destroy(new Error('Host shutdown readback timed out')));
    socket.once('error', error => error.code === 'ECONNREFUSED' ? resolve() : reject(error));
    socket.once('connect', () => {
      socket.destroy();
      reject(new Error('Test HTTP listener remained open'));
    });
  });

  const script = fileURLToPath(new URL('ncap-recover-test-settlements.mjs', import.meta.url));
  const settle = async () => JSON.parse((await execFile(process.execPath, [script, scope.proposal_id, '1'], {
    env: { NCAP_TEST_SETTLEMENT_DATABASE_URL: databaseUrl.href }, timeout: 15000,
  })).stdout);
  const receipts = await settle();
  assert.equal(receipts.length, 1);
  assert.ok(receipts[0].receipt_id);
  assert.deepEqual(await settle(), []);
  const { rows } = await query(`SELECT c.state,q.message_id,r.receipt_id,
      (SELECT count(*)::int FROM public.comind_usage_events WHERE reservation_id=c.reservation_id) AS usage_count
    FROM comind.cm_ncap_test_claim c JOIN comind.cm_ncap_test_settlement_intent q USING (execution_id)
    JOIN comind.cm_api_cost_receipt r USING (execution_id)
    WHERE c.proposal_id=$1 AND q.settled_at IS NOT NULL`, [scope.proposal_id]);
  assert.deepEqual(rows, [{
    state: 'reconciled', message_id: message.msg_id, receipt_id: receipts[0].receipt_id, usage_count: 1,
  }]);
  console.log('NCAP loopback HTTP hosted proof: one synthetic dispatch, one persisted response, one receipt, listener closed');
} finally {
  await app?.close();
  await closePool();
}
