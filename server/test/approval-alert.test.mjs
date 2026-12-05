import assert from 'node:assert/strict';
import test from 'node:test';
import { captureApprovalAlert } from '../dist/continuous-excellence/approval-alert.js';

const request = { source: 'foundry', requestId: 'approval-alert-fixture' };
const url = 'https://chatgpt.com/c/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const snapshot = {
  ...request, revision: '1', state: 'awaiting_operator', decision: 'verified_unanswered',
  expiresAt: 1001, provider: 'CoMind', action: 'Approve request',
  origin: { observedUrl: url, registeredUrl: url },
};

test('a source event produces one minimal alert across concurrent replay', async () => {
  const outbox = new Map();
  const bindings = {
    readRequest: async () => snapshot,
    now: () => 1000,
    enqueueIfCurrent: async (key, revision, alert) => {
      assert.deepEqual(key, request);
      assert.equal(revision, snapshot.revision);
      if (outbox.has(alert.id)) return false;
      outbox.set(alert.id, alert);
      return true;
    },
  };
  const outcomes = await Promise.all([captureApprovalAlert(request, bindings), captureApprovalAlert(request, bindings)]);
  assert.deepEqual(outcomes.sort(), ['not_queued', 'queued']);
  assert.equal(outbox.size, 1);
  const [{ id, ...alert }] = outbox.values();
  assert.match(id, /^[a-f0-9]{64}$/);
  assert.deepEqual(alert, {
    title: '🔔 Approval needed', provider: 'CoMind', action: 'Approve request', conversationUrl: url, expiresAt: 1001,
  });
});

test('suppress expired, answered, unreconciled and misrouted requests', async () => {
  const changes = [
    { expiresAt: 1000 }, { expiresAt: NaN }, { decision: 'answered' }, { decision: 'unreconciled' },
    { requestId: 'other' }, { source: 'codex' }, { state: 'closed' }, { origin: null },
    { origin: { observedUrl: url, registeredUrl: url.replace('aaaaaaaa', 'bbbbbbbb') } },
    { origin: { observedUrl: url, registeredUrl: url + '?auth=redacted' } },
    { origin: { observedUrl: url.replace('/c/', '/share/'), registeredUrl: url } },
  ];
  for (const change of changes) {
    const result = await captureApprovalAlert(request, {
      readRequest: async () => ({ ...snapshot, ...change }),
      now: () => 1000,
      enqueueIfCurrent: async () => assert.fail('ineligible approval was queued'),
    });
    assert.equal(result, 'suppressed');
  }
});

test('do not bypass the atomic queue guard when the pending revision changed', async () => {
  const result = await captureApprovalAlert(request, {
    readRequest: async () => snapshot,
    now: () => 1000,
    enqueueIfCurrent: async () => false,
  });
  assert.equal(result, 'not_queued');
});
