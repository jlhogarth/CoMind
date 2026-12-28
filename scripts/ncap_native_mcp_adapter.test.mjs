import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observeNativeTask, requestNativeCancellation } from './ncap_native_mcp_adapter.mjs';

const id = 'synthetic-task';
const options = { validateResult: result => result.content?.[0]?.text === 'verified' };
const snapshot = (status, extra = {}) => ({ taskId: id, status, ...extra });
const result = { content: [{ type: 'text', text: 'verified' }] };
function fixture(...snapshots) {
  const calls = [];
  return {
    calls,
    async waitFor(taskId, { onUpdate, signal }) {
      calls.push(['wait', taskId]);
      for (const task of snapshots) {
        signal.throwIfAborted();
        onUpdate(task);
      }
      return snapshots.at(-1);
    },
    async cancel(taskId) { calls.push(['cancel', taskId]); },
    async callTool() { assert.fail('must never submit or replay a tool'); },
    async update() { assert.fail('must never answer input on behalf of owner'); },
  };
}

test('native status observation and validated output only produce a candidate', async () => {
  const extension = fixture(snapshot('working'), snapshot('completed', { result }));
  const statuses = [];
  const value = await observeNativeTask(extension, id, { ...options, onStatus: s => statuses.push(s.state) });
  assert.deepEqual(value, { taskId: id, state: 'candidate', result });
  assert.deepEqual(statuses, ['working', 'completed']);
  assert.deepEqual(extension.calls, [['wait', id]]);
});
test('wrong task identity fails closed', async () => {
  assert.equal((await observeNativeTask(fixture(snapshot('completed', { taskId: 'other', result })), id, options)).reason, 'binding_or_status_invalid');
});
test('unknown status fails closed', async () => {
  assert.equal((await observeNativeTask(fixture(snapshot('invented')), id, options)).reason, 'binding_or_status_invalid');
});
test('input required is held instead of answering an elicitation', async () => {
  assert.equal((await observeNativeTask(fixture(snapshot('input_required')), id, options)).reason, 'input_requires_owner');
});
test('failed and cancelled are distinguished from completed', async () => {
  for (const state of ['failed', 'cancelled'])
    assert.deepEqual(await observeNativeTask(fixture(snapshot(state)), id, options), { taskId: id, state });
});
test('malformed completed result and tool-level errors are held', async () => {
  for (const value of [undefined, {}, { ...result, isError: true }])
    assert.equal((await observeNativeTask(fixture(snapshot('completed', { result: value })), id, options)).reason, 'result_invalid');
});
test('validation is required and asynchronous validators are not accepted as success', async () => {
  await assert.rejects(observeNativeTask(fixture(), id), TypeError);
  assert.equal((await observeNativeTask(fixture(snapshot('completed', { result })), id, { validateResult: async () => true })).reason, 'result_invalid');
  assert.equal((await observeNativeTask(fixture(snapshot('completed', { result })), id, { validateResult: async () => { throw new Error('validator rejected'); } })).reason, 'result_invalid');
});
test('interrupted observation can reattach to the same ID without submission', async () => {
  const extension = fixture(snapshot('completed', { result }));
  const controller = new AbortController();
  controller.abort();
  assert.equal((await observeNativeTask(extension, id, { ...options, signal: controller.signal })).reason, 'observation_interrupted');
  assert.equal((await observeNativeTask(extension, id, options)).state, 'candidate');
  assert.deepEqual(extension.calls, [['wait', id]]);
});
test('transport failure stays uncertain, reobserve only', async () => {
  const extension = fixture(snapshot('completed', { result }));
  const wait = extension.waitFor.bind(extension);
  extension.waitFor = async () => { throw new Error('disconnected'); };
  assert.equal((await observeNativeTask(extension, id, options)).reason, 'readback_uncertain');
  extension.waitFor = wait;
  assert.equal((await observeNativeTask(extension, id, options)).state, 'candidate');
});
test('cancel acknowledgement requires independent terminal readback', async () => {
  const extension = fixture(snapshot('cancelled'));
  assert.equal((await requestNativeCancellation(extension, id, options)).state, 'cancelled');
  assert.deepEqual(extension.calls, [['cancel', id], ['wait', id]]);
});
test('completion racing cancel is a candidate, not a cancellation receipt', async () => {
  assert.equal((await requestNativeCancellation(fixture(snapshot('completed', { result })), id, options)).state, 'candidate');
});
test('lost cancel acknowledgement does not resend', async () => {
  const extension = fixture(snapshot('cancelled'));
  extension.cancel = async taskId => { extension.calls.push(['cancel', taskId]); throw new Error('lost ack'); };
  assert.equal((await requestNativeCancellation(extension, id, options)).reason, 'cancel_ack_uncertain');
  assert.equal((await observeNativeTask(extension, id, options)).state, 'cancelled');
  assert.deepEqual(extension.calls, [['cancel', id], ['wait', id]]);
});
test('invalid timeout is rejected before transport', async () => {
  const extension = fixture();
  await assert.rejects(observeNativeTask(extension, id, { ...options, timeoutMs: 60_001 }), RangeError);
  assert.deepEqual(extension.calls, []);
});
