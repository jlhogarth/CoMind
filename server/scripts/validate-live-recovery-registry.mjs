import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const acceptedStates = new Set(['live_test_one_shot', 'live_manual_trigger', 'live_service', 'live_dependency', 'ephemeral_test']);
const allStates = new Set([...acceptedStates, 'staged_not_deployed', 'ready_preview_unverified', 'unknown_access_blocked', 'scheduled_test', 'on_demand_test']);
const sourceAccessStates = new Set(['supported_provider_api', 'canonical_comind_data', 'isolated_synthetic', 'provider_route_unverified', 'consumer_method_unverified']);
const proofStates = new Set(['verified_scenario', 'unproven']);
function required(value, name) {
  assert.equal(typeof value, 'string', `${name} must be a string`);
  assert.ok(value.trim(), `${name} is empty`);
}

export function validateRegistry(registry) {
  assert.equal(registry?.schemaVersion, 1);
  required(registry.observedDate, 'observedDate');
  assert.match(registry.observedDate, /^\d{4}-\d{2}-\d{2}$/);
  required(registry.inventoryScope, 'inventoryScope');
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
    assert.match(route.lastObservedDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(route.verifiedAt <= route.lastObservedDate && route.lastObservedDate <= registry.observedDate,
      `Inconsistent observation dates: ${route.routeId}`);
    assert.ok(sourceAccessStates.has(route.sourceAccess), `Missing source access classification: ${route.routeId}`);
    required(route.limitation, `${route.routeId}.limitation`);
    required(route.nextAction, `${route.routeId}.nextAction`);
    for (const url of route.evidenceUrls ?? []) {
      if (url.startsWith('https://github.com/jlhogarth/CoMind/blob/')) {
        assert.match(url, /^https:\/\/github\.com\/jlhogarth\/CoMind\/blob\/[0-9a-f]{40}\/.+/,
          `GitHub source evidence must pin an immutable commit: ${route.routeId}`);
      }
    }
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
      assert.ok(['supported_provider_api', 'canonical_comind_data'].includes(route.sourceAccess),
        `Automation source access unverified: ${route.routeId}`);
      required(route.sourceAccessEvidence, `${route.routeId}.sourceAccessEvidence`);
    } else {
      assert.match(route.automationBlocker?.ownerIssue ?? '', /^https:\/\/github\.com\/jlhogarth\/CoMind\/issues\/\d+$/);
      required(route.automationBlocker.reason, `${route.routeId}.automationBlocker.reason`);
      required(route.automationBlocker.wakeCondition, `${route.routeId}.automationBlocker.wakeCondition`);
    }
  }
  return { routes: ids.size, provenScenarios: registry.routes.filter(r => r.recoveryProofStatus === 'verified_scenario').length, automated: registry.routes.filter(r => r.automated).length };
}

if (process.argv[1]?.endsWith('validate-live-recovery-registry.mjs')) {
  const path = process.argv[2];
  if (!path) throw new Error('Registry file path required');
  process.stdout.write(`${JSON.stringify(validateRegistry(JSON.parse(readFileSync(path, 'utf8'))))}\n`);
}
