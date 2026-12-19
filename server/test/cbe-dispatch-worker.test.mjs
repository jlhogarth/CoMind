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
      if (sql.includes("details->>'triggerEventId'")) return { rows: [] };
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

test('an expired one-attempt return can be reconciled without submitting again', async () => {
  const { input, row, binding } = fixture();
  const receiptId = randomUUID();
  let recorded = false;
  let readbacks = 0;
  let closes = 0;
  const earlierReceiptId = randomUUID();
  const query = async (sql, args) => {
    if (sql.includes("event_type='recovery'")) return { rows: [row] };
    if (sql.includes("details->>'triggerEventId'")) {
      return { rows: recorded ? [{ event_id: receiptId }] :
        [{ event_id: earlierReceiptId, return_reason: 'handoff_submission_unverified' }] };
    }
    if (sql.startsWith('SELECT comind_pm.resolve_lane_conversation_binding')) {
      return { rows: [{ binding }] };
    }
    if (sql.includes('v_runbook_authority')) return { rows: [{ allowed: true }] };
    if (sql.includes('l.attempt_count=0')) assert.fail('a prior ambiguous receipt forbids claiming');
    if (sql.includes('l.attempt_count=1')) {
      assert.deepEqual(args, [input.eventId, `CBE return: ${input.eventId}`]);
      return { rows: [{ task_id: input.eventId }] };
    }
    assert.match(sql, /record_runbook_event/);
    assert.equal(recorded, false);
    const details = JSON.parse(args[4]);
    assert.equal(details.bindingEventId, binding.bindingEventId);
    assert.equal(details.readbackOnly, true);
    assert.equal(details.conversationReturned, true);
    recorded = true;
    return { rows: [{ receipt_id: receiptId }] };
  };
  const deps = {
    query,
    transaction: run => run(query),
    driverFactory(beforeSubmit) {
      return {
        deliver() { assert.fail('reconciliation cannot submit'); },
        async reconcile(observed) {
          readbacks++;
          assert.equal(observed.targetUrl, binding.registeredConversationUrl);
          assert.equal(observed.message, formatChatgptRecoveryHandoff(row.dispatch.details.handoff));
          await assert.rejects(beforeSubmit, /CBE_RECONCILIATION_CANNOT_SUBMIT/);
          return { finalUrl: observed.targetUrl, posted: false, alreadyPresent: true,
            responseStarted: true, persistentReadbackObserved: true };
        },
        async close() { closes++; },
      };
    },
  };
  assert.deepEqual(await runCbeDispatch(input, deps),
    { status: 'RETURNED', reason: 'reconciled_existing_delivery', receiptId });
  assert.deepEqual(await runCbeDispatch(input, deps), { status: 'ALREADY_RECORDED', receiptId });
  assert.equal(readbacks, 1);
  assert.equal(closes, 1);
});

test('reconciliation holds on absent, wrong-thread, or withdrawn evidence', async () => {
  for (const condition of ['live lease', 'missing receipt', 'wrong conversation', 'revoked authority']) {
    const { input, row, binding } = fixture();
    let readback = false;
    const query = async sql => {
      if (sql.includes("event_type='recovery'")) return { rows: [row] };
      if (sql.includes("details->>'triggerEventId'")) return { rows: [] };
      if (sql.startsWith('SELECT comind_pm.resolve_lane_conversation_binding')) {
        return { rows: [{ binding }] };
      }
      if (sql.includes('v_runbook_authority')) {
        return { rows: [{ allowed: condition !== 'revoked authority' || !readback }] };
      }
      if (sql.includes('l.attempt_count=0')) return { rows: [] };
      if (sql.includes('l.attempt_count=1')) {
        return { rows: condition === 'live lease' ? [] : [{ task_id: input.eventId }] };
      }
      assert.fail('uncertain or unauthorized reconciliation cannot write a receipt');
    };
    const result = await runCbeDispatch(input, {
      query,
      transaction: run => run(query),
      driverFactory() {
        assert.notEqual(condition, 'live lease');
        return {
          deliver() { assert.fail('must never submit during reconciliation'); },
          async reconcile() {
            readback = true;
            if (condition === 'missing receipt') throw new Error('unverified');
            return {
              finalUrl: condition === 'wrong conversation' ? `https://chatgpt.com/c/${randomUUID()}`
                : binding.registeredConversationUrl,
              posted: false, alreadyPresent: true, responseStarted: true, persistentReadbackObserved: true,
            };
          },
          async close() {},
        };
      },
    });
    assert.deepEqual(result, { status: 'BLOCKED', reason: 'exact_task_unavailable_or_requires_reconciliation' });
  }
});

test('current CLEAR without explicit observer approval holds before claiming or opening a browser', async () => {
  const { input, row, binding } = fixture();
  let observerChecks = 0;
  const result = await runCbeDispatch(input, {
    async query(sql, args) {
      if (sql.includes("event_type='recovery'")) return { rows: [row] };
      if (sql.includes("details->>'triggerEventId'")) return { rows: [] };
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
      if (sql.includes("details->>'triggerEventId'")) return { rows: [] };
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
      if (sql.includes("details->>'triggerEventId'")) return { rows: [] };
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
