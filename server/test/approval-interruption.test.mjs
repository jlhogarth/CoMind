import test from 'node:test';
import assert from 'node:assert/strict';

const { planApprovalInterruption } = await import('../dist/continuous-excellence/approval-interruption.js');

const baseline = {
  operationId: 'rdep-001-test-migration-20261129',
  authority: 'authorized',
  platformConfirmation: 'not_required',
  providerReadback: 'not_applied',
  retryIsIdempotent: true,
  retryBudgetRemaining: true,
  independentWorkAvailable: true,
};

test('completed durable state is not replayed because a prompt expired', () => {
  const result = planApprovalInterruption({ ...baseline, providerReadback: 'completed' });
  assert.equal(result.decision, 'completed');
  assert.equal(result.affectedActionAllowed, false);
});

test('bounded duplicate-safe retry only follows verified non-application', () => {
  const result = planApprovalInterruption(baseline);
  assert.equal(result.decision, 'retry');
  assert.equal(result.affectedActionAllowed, true);
});

test('unknown effect or unknown platform boundary cannot be retried blindly', () => {
  for (const change of [{ providerReadback: 'uncertain' }, { providerReadback: 'unavailable' }, { platformConfirmation: 'unknown' }]) {
    const result = planApprovalInterruption({ ...baseline, ...change });
    assert.equal(result.decision, 'reconcile');
    assert.equal(result.affectedActionAllowed, false);
    assert.equal(result.independentWorkAllowed, true);
  }
});

test('a real platform confirmation or missing authority is not bypassed', () => {
  for (const change of [{ platformConfirmation: 'required' }, { authority: 'requires_approval' }, { authority: 'unknown' }]) {
    const result = planApprovalInterruption({ ...baseline, ...change });
    assert.equal(result.decision, 'escalate');
    assert.equal(result.affectedActionAllowed, false);
  }
});

test('unsafe or exhausted retry keeps independent authorized work moving', () => {
  for (const change of [{ retryIsIdempotent: false }, { retryBudgetRemaining: false }]) {
    const result = planApprovalInterruption({ ...baseline, ...change });
    assert.equal(result.decision, 'continue_independent');
    assert.equal(result.affectedActionAllowed, false);
  }
});
