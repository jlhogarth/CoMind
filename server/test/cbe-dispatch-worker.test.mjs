import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { formatChatgptRecoveryHandoff } from '../dist/browser-executor/chatgpt-handoff.js';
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
        stallEvidenceId: randomUUID(),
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
      if (sql.startsWith('SELECT event_id FROM comind_pm.v_runbook_timeline')) return { rows: [] };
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

test('current CLEAR without explicit observer approval holds before claiming or opening a browser', async () => {
  const { input, row, binding } = fixture();
  let observerChecks = 0;
  const result = await runCbeDispatch(input, {
    async query(sql, args) {
      if (sql.includes("event_type='recovery'")) return { rows: [row] };
      if (sql.startsWith('SELECT event_id FROM comind_pm.v_runbook_timeline')) return { rows: [] };
      if (sql.startsWith('SELECT comind_pm.resolve_lane_conversation_binding')) return { rows: [{ binding }] };
      if (args[2] === 'cbe_chatgpt_return') return { rows: [{ allowed: true }] };
      observerChecks += 1;
      const digest = createHash('sha256').update(formatChatgptRecoveryHandoff(row.dispatch.details.handoff)).digest('hex');
      assert.deepEqual(args, [row.project_key, input.workKey, 'cbe_observed_chatgpt_wake', input.eventId,
        180, binding.bindingEventId, binding.externalConversationId, digest, row.dispatch.details.authorityRef,
        row.dispatch.details.stallEvidenceId]);
      assert.match(sql, /r\.event_id::text=s\.details #>> '\{aedStallEvidence,data,originRequestEventId\}'/);
      assert.match(sql, /r\.details #>> '\{aedStallEvidence,data,userMessageId\}'/);
      return { rows: [{ allowed: false }] };
    },
    async transaction() { assert.fail('observer approval must precede claim'); },
    driverFactory() { assert.fail('observer approval must precede the browser'); },
  });
  assert.equal(observerChecks, 1);
  assert.deepEqual(result, { status: 'BLOCKED', reason: 'observer_approval_not_current' });
});

test('a historical recovery event without correlation cannot claim a wake even with CLEAR', async () => {
  const { input, row, binding } = fixture();
  delete row.dispatch.details.stallEvidenceId;
  const result = await runCbeDispatch(input, {
    async query(sql, args) {
      if (sql.includes("event_type='recovery'")) return { rows: [row] };
      if (sql.startsWith('SELECT event_id FROM comind_pm.v_runbook_timeline')) return { rows: [] };
      if (sql.startsWith('SELECT comind_pm.resolve_lane_conversation_binding')) return { rows: [{ binding }] };
      assert.equal(args[2], 'cbe_chatgpt_return');
      return { rows: [{ allowed: true }] };
    },
    async transaction() { assert.fail('must not claim without correlation'); },
    driverFactory() { assert.fail('must not open a browser without correlation'); },
  });
  assert.deepEqual(result, { status: 'BLOCKED', reason: 'stall_correlation_required' });
});

test('observer approval that becomes unavailable after claim prevents browser creation and finalizes the lease', async () => {
  const { input, row, binding } = fixture();
  const leaseToken = randomUUID();
  const receiptId = randomUUID();
  let observerChecks = 0;
  const result = await runCbeDispatch(input, {
    async query(sql, args) {
      if (sql.includes("event_type='recovery'")) return { rows: [row] };
      if (sql.startsWith('SELECT event_id FROM comind_pm.v_runbook_timeline')) return { rows: [] };
      if (sql.startsWith('SELECT comind_pm.resolve_lane_conversation_binding')) return { rows: [{ binding }] };
      if (args[2] === 'cbe_chatgpt_return') return { rows: [{ allowed: true }] };
      assert.equal(args[2], 'cbe_observed_chatgpt_wake');
      return { rows: [{ allowed: ++observerChecks === 1 }] };
    },
    async transaction(run) {
      return run(async (sql, args) => {
        if (sql.includes('FOR UPDATE OF l')) return { rows: [{ task_id: input.eventId }] };
        if (sql.includes('cm_cbe_claim_return_work')) return { rows: [{ task_id: input.eventId, lease_token: leaseToken, fencing_epoch: '1' }] };
        if (sql.includes('cm_foundry_finish_work')) {
          assert.deepEqual(args, [input.eventId, input.workerId, leaseToken, 1, false]);
          return { rows: [{ finished: true }] };
        }
        assert.match(sql, /record_runbook_event/);
        assert.equal(JSON.parse(args[6]).returnReason, 'observer_approval_not_current');
        return { rows: [{ receipt_id: receiptId }] };
      });
    },
    driverFactory() { assert.fail('a revoked approval must never construct the browser'); },
  });
  assert.equal(observerChecks, 2);
  assert.deepEqual(result, { status: 'RETURN_UNAVAILABLE', reason: 'observer_approval_not_current', receiptId });
});
