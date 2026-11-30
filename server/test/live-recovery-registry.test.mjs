import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRegistry } from '../scripts/validate-live-recovery-registry.mjs';

const file = new URL('../../docs/evidence/aed-app-002-live-recovery-registry.json', import.meta.url);
const registry = JSON.parse(readFileSync(file, 'utf8'));
const clone = () => structuredClone(registry);

test('current live registry validates without claiming universal automation', () => {
  assert.deepEqual(validateRegistry(registry), { routes: 8, provenScenarios: 3, automated: 0 });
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
