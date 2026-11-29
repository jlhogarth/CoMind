import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { runCbeDispatch } from '../dist/browser-executor/dispatch-worker.js';

function fixture() {
  const input = { eventId: randomUUID(), workKey: 'fixture-lane', workerId: 'fixture-worker' };
  const authorityId = randomUUID();
  const bindingId = randomUUID();
  const conversationId = randomUUID();
  const url = 'https://chatgpt.com/c/' + conversationId;
  const row = {
    project_key: 'fixture-project',
    dispatch: {
      event_id: input.eventId, work_key: input.workKey, summary: 'Fixture repair',
      result_summary: null, next_action: null,
      details: {
        cbeDispatchAuthorized: true, clearApproved: true, authorityRef: authorityId,
        recoveryOwnershipReleased: true, controllerMayContinueImplementation: false,
        handoff: {
          workKey: input.workKey, recoveryId: input.eventId, reasonCode: 'fixture',
          repairSummary: 'Fixture repair', verifiedState: 'Fixture verified', nextAction: 'Read fixture reply',
        },
      },
    },
  };
  const binding = { status: 'active', bindingEventId: bindingId, executionSurface: 'chatgpt',
    externalConversationId: conversationId, registeredConversationUrl: url };
  return { input, row, binding };
}

test('a dispatch flag in the recovery event does not supply current CLEAR', async () => {
  const { input, row, binding } = fixture();
  const result = await runCbeDispatch(input, {
    async query(sql) {
      if (sql.includes("event_type='recovery'")) return { rows: [row] };
      if (sql.includes("event_type='verification'")) return { rows: [] };
      if (sql.startsWith('SELECT comind_pm.resolve_lane_conversation_binding')) return { rows: [{ binding }] };
      assert.match(sql, /v_runbook_authority/);
      return { rows: [{ allowed: false }] };
    },
    async transaction() { assert.fail('must not claim a task before clearance'); },
    driverFactory() { assert.fail('must not construct a browser before clearance'); },
  });
  assert.deepEqual(result, { status: 'BLOCKED', reason: 'clearance_not_current' });
});

test('an existing durable receipt short-circuits claim and browser creation', async () => {
  const { input, row } = fixture();
  const receiptId = randomUUID();
  const result = await runCbeDispatch(input, {
    async query(sql, args) {
      if (sql.includes("event_type='recovery'")) return { rows: [row] };
      assert.match(sql, /details->>'triggerEventId'/);
      assert.equal(args[3], input.eventId);
      return { rows: [{ event_id: receiptId }] };
    },
    async transaction() { assert.fail('a recorded dispatch must not claim again'); },
    driverFactory() { assert.fail('a recorded dispatch must not construct a browser'); },
  });
  assert.deepEqual(result, { status: 'ALREADY_RECORDED', receiptId });
});
