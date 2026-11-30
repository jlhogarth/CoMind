import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const acceptedStates = new Set(['live_test_one_shot', 'live_manual_trigger', 'live_service', 'live_dependency']);
const allStates = new Set([...acceptedStates, 'staged_not_deployed', 'ready_preview_unverified', 'unknown_access_blocked']);
const proofStates = new Set(['verified_scenario', 'unproven']);
function required(value, name) {
  assert.equal(typeof value, 'string', `${name} must be a string`);
  assert.ok(value.trim(), `${name} is empty`);
}

export function validateRegistry(registry) {
  assert.equal(registry?.schemaVersion, 1);
  required(registry.observedDate, 'observedDate');
  assert.ok(Array.isArray(registry.routes) && registry.routes.length > 0);
  const ids = new Set();
  for (const route of registry.routes) {
    required(route.routeId, 'routeId');
    assert.ok(!ids.has(route.routeId), `Duplicate route: ${route.routeId}`);
    ids.add(route.routeId);
    assert.match(route.ownerIssue, /^https:\/\/github\.com\/jlhogarth\/CoMind\/issues\/\d+$/);
    assert.ok(allStates.has(route.routeState), `Invalid route state: ${route.routeId}`);
    assert.ok(proofStates.has(route.recoveryProofStatus), `Invalid proof state: ${route.routeId}`);
    assert.equal(typeof route.automated, 'boolean');
    required(route.verifiedAt, `${route.routeId}.verifiedAt`);
    required(route.limitation, `${route.routeId}.limitation`);
    required(route.nextAction, `${route.routeId}.nextAction`);
    if (route.recoveryProofStatus === 'verified_scenario') {
      assert.ok(acceptedStates.has(route.routeState), `Proof without live route: ${route.routeId}`);
      for (const key of ['scenario', 'interruption', 'recovery', 'independentReceipt']) required(route[key], `${route.routeId}.${key}`);
      assert.ok(route.evidenceUrls?.length, `Missing evidence: ${route.routeId}`);
      for (const url of route.evidenceUrls) assert.match(url, /^https:\/\//);
    }
    if (route.automated) {
      assert.equal(route.routeState, 'live_service', `Automated route must be live service: ${route.routeId}`);
      assert.equal(route.recoveryProofStatus, 'verified_scenario', `Automated route lacks recovery proof: ${route.routeId}`);
      required(route.unattendedTriggerReceipt, `${route.routeId}.unattendedTriggerReceipt`);
      required(route.restartReceipt, `${route.routeId}.restartReceipt`);
      required(route.consumerReceipt, `${route.routeId}.consumerReceipt`);
      required(route.rollbackOrStop, `${route.routeId}.rollbackOrStop`);
    }
  }
  return { routes: ids.size, provenScenarios: registry.routes.filter(r => r.recoveryProofStatus === 'verified_scenario').length, automated: registry.routes.filter(r => r.automated).length };
}

if (process.argv[1]?.endsWith('validate-live-recovery-registry.mjs')) {
  const path = process.argv[2];
  if (!path) throw new Error('Registry file path required');
  process.stdout.write(`${JSON.stringify(validateRegistry(JSON.parse(readFileSync(path, 'utf8'))))}\n`);
}
