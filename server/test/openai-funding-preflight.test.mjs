import assert from 'node:assert/strict';
import test from 'node:test';

const {
  buildOpenAIProviderExecutionEnvelope,
  executeGovernedOpenAIProviderExecutionEnvelope,
  executeGovernedOpenAIProviderStreamingEnvelope,
} = await import('../dist/providers/openai-execution.js');
const { openAIRulebookInput } = await import('./support/rulebook-execution-preflight.mjs');

for (const [name, dispatch] of [
  ['response', executeGovernedOpenAIProviderExecutionEnvelope],
  ['stream', executeGovernedOpenAIProviderStreamingEnvelope],
]) {
  for (const stop of ['funding_revoked', 'fence_denied']) {
    test(`${name} atomic ${stop} blocks provider dispatch after admission`, async () => {
      const reached = [];
      let checks = 0;
      const envelope = buildOpenAIProviderExecutionEnvelope({
        conversationId: '11111111-1111-4111-8111-111111111111',
        messages: [{ role: 'user', content: 'Synthetic stopped Test dispatch.' }],
      }, {
        model: 'gpt-6-luna', processingMode: 'standard', executionRole: 'root',
        reasoningEffort: 'low', maxOutputTokens: 64, timeoutMs: 1000, maxRetries: 0,
      });
      await assert.rejects(dispatch(
        { async create() { assert.fail('stopped call must not reach provider'); } },
        envelope,
        { name: 'synthetic-counter', async countInputTokens() { return 10; } },
        undefined, undefined, openAIRulebookInput(),
        { async checkFunding() {
          reached.push('funding');
          if (++checks === 2 && stop === 'funding_revoked') throw new Error('synthetic funding revoked');
        } },
        {
          async admit() { reached.push('admit'); return { execution_id: 'synthetic-execution', reservation_id: '123', epoch: 1 }; },
          async claimDispatch() { reached.push('fence'); return false; },
          async markUncertain() { assert.fail('no dispatch occurred'); },
        }
      ), stop === 'funding_revoked' ? /synthetic funding revoked/ : /dispatch was fenced/);
      assert.deepEqual(reached, stop === 'funding_revoked'
        ? ['funding', 'admit', 'funding'] : ['funding', 'admit', 'funding', 'fence']);
    });
  }
  for (const role of ['root', 'draft', 'verifier', 'repair']) {
    test(`${name} ${role} funding without bound authority fails before count, reserve or dispatch`, async () => {
      const reached = [];
      const envelope = buildOpenAIProviderExecutionEnvelope({
        conversationId: '11111111-1111-4111-8111-111111111111',
        messages: [{ role: 'user', content: 'Synthetic funding denial.' }],
      }, {
        model: 'gpt-6-luna', processingMode: 'standard', executionRole: role,
        reasoningEffort: 'low', maxOutputTokens: 64, timeoutMs: 1000, maxRetries: 0,
      });

      await assert.rejects(dispatch(
        { async create() { reached.push('provider'); throw new Error('must not dispatch'); } },
        envelope,
        { name: 'synthetic-counter', async countInputTokens() { reached.push('count'); return 10; } },
        { async reserveProviderExecution() { reached.push('reserve'); throw new Error('must not reserve'); } },
        undefined,
        openAIRulebookInput()
      ), /CREDIT_FUNDING_AUTHORITY_UNBOUND/);
      assert.deepEqual(reached, []);
    });
  }
}

for (const [name, dispatch] of [
  ['response', executeGovernedOpenAIProviderExecutionEnvelope],
  ['stream', executeGovernedOpenAIProviderStreamingEnvelope],
]) {
  for (const role of ['root', 'draft', 'verifier', 'repair']) {
    test(`${name} ${role} uses atomic Test admission and a second funding check before dispatch`, async () => {
      const reached = [];
      const envelope = buildOpenAIProviderExecutionEnvelope({
        conversationId: '11111111-1111-4111-8111-111111111111',
        messages: [{ role: 'user', content: 'Synthetic atomic funding proof.' }],
      }, {
        model: 'gpt-6-luna', processingMode: 'standard', executionRole: role,
        reasoningEffort: 'low', maxOutputTokens: 64, timeoutMs: 1000, maxRetries: 0,
      });
      const response = { id: `synthetic-${name}-${role}` };
      const result = await dispatch(
        { async create(request) {
          reached.push('provider');
          assert.equal(request.stream === true, name === 'stream');
          return response;
        } },
        envelope,
        { name: 'synthetic-counter', async countInputTokens() { reached.push('count'); return 10; } },
        undefined,
        undefined,
        openAIRulebookInput(),
        { async checkFunding() { reached.push('funding'); } },
        {
          async admit({ envelope: admitted, exposure_quote: quote }) {
            reached.push('admit');
            assert.equal(admitted.fingerprint, envelope.fingerprint);
            assert.ok(quote.maximum_exposure_usd > 0);
            return { execution_id: 'synthetic-execution', reservation_id: '123', epoch: 1 };
          },
          async claimDispatch(id, epoch) {
            reached.push('fence');
            assert.equal(id, 'synthetic-execution');
            assert.equal(epoch, 1);
            return true;
          },
          async markUncertain() { assert.fail('successful provider must not be uncertain'); },
        }
      );
      assert.deepEqual(reached, ['funding', 'count', 'admit', 'funding', 'fence', 'provider']);
      assert.strictEqual(result.response, response);
      assert.equal(result.receipt.paid_execution.execution_id, 'synthetic-execution');
    });
  }
}
