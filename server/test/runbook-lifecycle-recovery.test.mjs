import test from 'node:test';
import assert from 'node:assert/strict';
import { getRecoveryConfig, runRecoveryCheck } from '../dist/runbook/lifecycle-recovery.js';

const slot = { volumeId: 'synthetic-runbook', scheduledFor: '2026-12-21T14:00:00.000Z' };
const clock = () => '2026-12-21T14:15:00.000Z';

test('requires the scoped Test database and defaults off', () => {
  assert.equal(getRecoveryConfig({}), null);
  const config = { DRB_RUNBOOK_RECOVERY: 'test', DRB_RUNBOOK_RECOVERY_DATABASE_CA_FILE: '/mnt/ca.pem' };
  const url = 'postgres://comind_runbook_recovery_login@db.sbgfuanxiqepcoboxzcl.supabase.co/postgres';
  assert.throws(() => getRecoveryConfig({ ...config, DRB_RUNBOOK_RECOVERY_DATABASE_URL: url }));
  assert.throws(() => getRecoveryConfig({ ...config,
    DRB_RUNBOOK_RECOVERY_DATABASE_URL: url.replace('recovery_login', 'scheduler_login') + '?sslmode=verify-full' }));
  assert.equal(getRecoveryConfig({ ...config, DRB_RUNBOOK_RECOVERY_DATABASE_URL: url + '?sslmode=verify-full' }).connectionString, url);
});

test('skips Docs when primary, replay, or inactive state already resolves the check', async () => {
  for (const outcome of ['primary_present', 'replayed', 'inactive']) {
    const result = await runRecoveryCheck(slot, async () => ({ outcome }),
      async () => assert.fail('Unexpected document read'), clock);
    assert.equal(result.outcome, outcome);
  }
});

test('submits validated measurement or a bounded failure for the original slot', async () => {
  const calls = [];
  const check = async (...input) => {
    calls.push(input);
    return { outcome: input.length === 1 ? 'measure' : 'recovered' };
  };
  await runRecoveryCheck(slot, check, async () => ({ snapshot: {
    documentId: slot.volumeId, tabs: [{ tabId: 'tab', body: { content: [{ endIndex: 350001 }] } }],
  } }), clock);
  await runRecoveryCheck(slot, check, async () => { throw new Error('provider unavailable'); }, clock);
  assert.deepEqual(calls, [[slot.scheduledFor], [slot.scheduledFor, 'review', 350000],
    [slot.scheduledFor], [slot.scheduledFor, 'unavailable', null]]);
});
