import assert from 'node:assert/strict';
import test from 'node:test';
import { CurrentRuntimeTestAtomicAdmission } from '../dist/providers/current-runtime-test-atomic-admission.js';

test('Test admission binds the exact proposal and project and refuses ambiguous dispatch', async () => {
  const calls = [];
  const coordinator = new CurrentRuntimeTestAtomicAdmission(async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('cm_ncap_admit_test_request')) {
      return { rows: [{ execution_id: 'synthetic-execution', reservation_id: '17', epoch: '2' }] };
    }
    if (sql.includes('cm_ncap_claim_test_dispatch')) return { rows: [{ admitted: false }] };
    throw new Error('Unexpected query');
  }, {
    proposalId: 'synthetic-proposal',
    apiOrganizationId: 'synthetic-org',
    apiProjectId: 'synthetic-test-project',
  });
  const admitted = await coordinator.admit({
    envelope: {
      provider: 'openai',
      fingerprint: 'sha256:' + 'a'.repeat(64),
      execution_role: 'root',
      requested_model: 'synthetic-model',
      max_retries: 0,
    },
    operation_name: 'responses.create',
    input_token_preflight: { input_tokens: 20 },
    exposure_quote: {
      provider: 'openai', currency: 'USD', quotable: true,
      maximum_exposure_usd: 0.2, max_output_tokens: 64, failure_reason: null,
    },
    requested_tool_calls: 0,
  });
  assert.deepEqual(admitted, { execution_id: 'synthetic-execution', reservation_id: '17', epoch: 2 });
  assert.deepEqual(calls[0].params, [
    'synthetic-proposal', 'sha256:' + 'a'.repeat(64), 'responses.create',
    'root', 'synthetic-model', 0.2, 20, 64, 0,
    'synthetic-org', 'synthetic-test-project',
  ]);
  assert.equal(await coordinator.claimDispatch(admitted.execution_id, admitted.epoch), false);
  assert.deepEqual(calls[1].params, ['synthetic-execution', 2]);
});
