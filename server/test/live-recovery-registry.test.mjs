import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRegistry } from '../scripts/validate-live-recovery-registry.mjs';

const file = new URL('../../docs/evidence/aed-app-002-live-recovery-registry.json', import.meta.url);
const registry = JSON.parse(readFileSync(file, 'utf8'));
const clone = () => structuredClone(registry);

test('current live registry validates without claiming universal automation', () => {
  assert.deepEqual(validateRegistry(registry), { routes: 19, provenScenarios: 5, automated: 0 });
});

test('GitHub source evidence survives branch deletion by pinning an immutable commit', () => {
  const copy = clone();
  const route = copy.routes.find(r => r.routeId === 'approval-runbook-isolated-process-proof');
  route.evidenceUrls = ['https://github.com/jlhogarth/CoMind/blob/temporary-test-branch/docs/evidence/proof.jsonl'];
  assert.throws(() => validateRegistry(copy), /must pin an immutable commit/);
});

test('unaccepted routes require a precise blocker, resolver and wake condition', () => {
  for (const field of ['ownerIssue', 'reason', 'wakeCondition']) {
    const copy = clone(); delete copy.routes[0].automationBlocker[field];
    assert.throws(() => validateRegistry(copy));
  }
});

test('source uncertainty cannot be turned into automation by filling receipt labels', () => {
  const copy = clone(), route = copy.routes.find(r => r.sourceAccess === 'consumer_method_unverified');
  Object.assign(route, { automated: true, routeState: 'live_service', recoveryProofStatus: 'verified_scenario',
    evidenceUrls: ['https://github.com/jlhogarth/CoMind/issues/598'], scenario: 'synthetic test', interruption: 'synthetic interruption', recovery: 'synthetic recovery',
    independentReceipt: 'synthetic receipt', unattendedTriggerReceipt: 'synthetic trigger', restartReceipt: 'synthetic restart',
    consumerReceipt: 'synthetic consumer', rollbackOrStop: 'synthetic stop' });
  assert.throws(() => validateRegistry(copy), /Automation source access unverified/);
});

test('observation dates cannot predate the evidence or exceed the inventory date', () => {
  const copy = clone(); copy.routes[0].lastObservedDate = '2026-11-28';
  assert.throws(() => validateRegistry(copy), /Inconsistent observation dates/);
  const future = new Date(copy.observedDate);
  future.setUTCDate(future.getUTCDate() + 1);
  copy.routes[0].lastObservedDate = future.toISOString().slice(0, 10);
  assert.throws(() => validateRegistry(copy), /Inconsistent observation dates/);
});

test('a staged route cannot be marked as a proven live recovery', () => {
  const copy = clone();
  copy.routes[4].recoveryProofStatus = 'verified_scenario';
  assert.throws(() => validateRegistry(copy), /Proof without live route/);
});

test('a live service cannot be called automated without unattended and restart receipts', () => {
  const copy = clone();
  copy.routes[2].automated = true;
  copy.routes[2].recoveryProofStatus = 'verified_scenario';
  Object.assign(copy.routes[2], { scenario: 'a', interruption: 'b', recovery: 'c', independentReceipt: 'd', evidenceUrls: ['https://github.com/jlhogarth/CoMind/issues/491'] });
  assert.throws(() => validateRegistry(copy), /unattendedTriggerReceipt/);
});

test('no recovery proof can omit an independent receipt or evidence URL', () => {
  for (const field of ['independentReceipt', 'evidenceUrls']) {
    const copy = clone();
    copy.routes[0][field] = field === 'evidenceUrls' ? [] : null;
    assert.throws(() => validateRegistry(copy));
  }
});

test('peer observation alone does not prove independent recovery', () => {
  const route = registry.routes.find(r => r.routeId === 'agcol004-peer-review');
  assert.equal(route.routeState, 'scheduled_test');
  assert.equal(route.recoveryProofStatus, 'unproven');
  assert.equal(route.automated, false);
});
