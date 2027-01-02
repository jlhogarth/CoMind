import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { requireGovernedTestConsumers, governedTestOwners } from '../scripts/governed-test-preflight.mjs';

const now = Date.parse('2026-11-29T23:00:00Z');
const consumers = governedTestOwners.map((id, i) => ({ id, token: String(i).repeat(32),
  projects: ['COMIND'], expiresAt: new Date(now + 120_001).toISOString() }));

test('both intended consumers must remain usable beyond the bounded proof window', () => {
  assert.deepEqual(requireGovernedTestConsumers(consumers, now), governedTestOwners);
  assert.throws(() => requireGovernedTestConsumers(consumers.map(p => ({ ...p,
    expiresAt: new Date(now + 120_000).toISOString() })), now), /consumer_unusable/);
});

test('actual proof entry rejects unusable consumers before attempting its database path', () => {
  for (const change of [{ expiresAt: '2026-11-24T07:54:10.938Z' }, { disabled: true }, { projects: ['OTHER'] }, { id: 'unregistered-owner' }]) {
    const principals = consumers.map(p => ({ ...p, expiresAt: '2030-01-01T00:00:00Z' }));
    Object.assign(principals[0], change);
    const result = spawnSync(process.execPath, ['scripts/aed-crp-railway-governed-test.mjs'], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 5000,
      env: { ...process.env,
        AED_CRP_TEST_DATABASE_URL: 'postgresql://synthetic:synthetic@postgres.railway.internal:5432/railway',
        AED_CRP_PRINCIPALS_JSON: JSON.stringify(principals), AED_CRP_TEST_ONLY: 'true', PORT: '3012',
        RAILWAY_PROJECT_ID: 'ff31f299-0771-4126-9381-731417771e12',
        RAILWAY_ENVIRONMENT_ID: 'f9371d64-57a4-4b2e-8665-84fe040ef90c',
      },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /governed_test_consumer_unusable/);
    assert.ok(!result.stderr.includes('getaddrinfo'));
    assert.equal(result.stdout, '');
  }
});
