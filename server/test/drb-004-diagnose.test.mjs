import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diagnoseDueSlot } from '../scripts/drb-004-diagnose.mjs';

const dueAt = '2026-11-30T14:00:00.000Z';
const deadlineAt = '2026-11-30T14:30:00.000Z';
const checked = '2026-12-01T04:39:40.946Z';
const observedAt = '2026-12-01T05:19:00Z';
const run = { event: 'schedule', dueAt, createdAt: '2026-12-01T04:39:20Z',
  originalRunnerStartedAt: '2026-12-01T04:39:25.259Z' };
const receipt = { trigger: 'scheduled', dueAt, observedAt: checked, size: 'review' };
const diagnose = (runs, receipts, observation = observedAt) => diagnoseDueSlot({
  dueAt, deadlineAt, observedAt: observation,
  provider: { state: 'verified', runs }, ledger: { state: 'verified', receipts },
});

test('November 30 provider and ledger evidence places the delay before run creation', () => {
  const result = diagnose([run], [receipt]);
  assert.equal(result.stage, 'deadline_before_run_creation');
  assert.equal(result.outcome, 'late');
  assert.deepEqual(result.timing, {
    runCreatedAfterDueMs: 52_760_000,
    runnerStartedAfterRunCreatedMs: 5_259,
    receiptAfterDeadlineMs: 50_980_946,
  });
});

test('waiting, missing and unavailable evidence remain distinct and manual activity does not count', () => {
  assert.equal(diagnose([], [], '2026-11-30T14:29:59Z').stage, 'waiting');
  assert.equal(diagnose([{ ...run, event: 'workflow_dispatch' }],
    [{ ...receipt, trigger: 'probe' }]).stage, 'no_scheduled_run_visible');
  assert.equal(diagnoseDueSlot({ dueAt, deadlineAt, observedAt,
    provider: { state: 'unavailable' }, ledger: { state: 'verified', receipts: [] },
  }).stage, 'evidence_unavailable');
  assert.equal(diagnose([], [receipt]).stage, 'unattributed_receipt');
});

test('an early run distinguishes runner delay, worker delay, missing receipt and missing timing', () => {
  const early = { ...run, createdAt: '2026-11-30T14:07:00Z' };
  assert.equal(diagnose([early], [receipt]).stage, 'deadline_before_runner_start');
  const started = { ...early, originalRunnerStartedAt: '2026-11-30T14:07:04Z' };
  assert.equal(diagnose([started], [receipt]).stage, 'deadline_after_runner_start');
  assert.equal(diagnose([started], []).stage, 'run_without_receipt');
  assert.equal(diagnose([{ ...early, originalRunnerStartedAt: null }], [receipt]).stage,
    'runner_timing_unavailable');
  const prompt = { ...receipt, observedAt: '2026-11-30T14:08:00Z' };
  assert.equal(diagnose([started], [prompt]).stage, 'on_time');
  assert.equal(diagnose([started], [{ ...prompt, size: 'unavailable' }]).stage, 'measurement_failed');
});

test('conflicting evidence and impossible ordering require reconciliation', () => {
  assert.equal(diagnose([run], [receipt, receipt]).stage, 'conflicting_evidence');
  assert.equal(diagnose([{ ...run, originalRunnerStartedAt: dueAt }], [receipt]).stage,
    'inconsistent_timestamps');
});
