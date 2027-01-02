import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostedFoundryReadinessReason, waitForHostedFoundryPrerequisite } from '../dist/aed-temporal/foundry-host-config.js';

test('lets the reviewed worker wait for operator admission after startup', async () => {
  let now = 0;
  let checks = 0;
  const result = await waitForHostedFoundryPrerequisite(async () => {
    checks++;
    if (now < 4_000) throw new Error('no fresh approval');
  }, 10_000, () => false, () => now, async (milliseconds) => { now += milliseconds; });
  assert.equal(result, true);
  assert.equal(checks, 3);
});

test('an unavailable prerequisite times out without accepting or making a late attempt', async () => {
  let now = 0;
  const checkpoints = [];
  const result = await waitForHostedFoundryPrerequisite(async () => {
    checkpoints.push(now);
    throw new Error('disabled login');
  }, 4_500, () => false, () => now, async (milliseconds) => { now += milliseconds; });
  assert.equal(result, false);
  assert.deepEqual(checkpoints, [0, 2_000, 4_000]);
  assert.equal(now, 4_500);
});

test('a stop or a check completed at the cutoff cannot unlock work', async () => {
  let now = 0;
  const stop = await waitForHostedFoundryPrerequisite(
    async () => assert.fail('A stopped worker should not check'), 10_000, () => true, () => now,
  );
  assert.equal(stop, false);
  const late = await waitForHostedFoundryPrerequisite(async () => { now = 10_000; },
    10_000, () => false, () => now);
  assert.equal(late, false);
});

test('readiness diagnostics label distinct failures and exclude driver messages', async () => {
  let now = 0;
  const reports = [];
  const result = await waitForHostedFoundryPrerequisite(async () => {
    const code = now < 4_000 ? '28P01' : 'ERR_TLS_CERT_ALTNAME_INVALID';
    throw Object.assign(new Error('private driver text'), { code });
  }, 6_500, () => false, () => now, async (milliseconds) => { now += milliseconds; },
  reason => reports.push(reason));
  assert.equal(result, false);
  assert.deepEqual(reports, ['database_authentication', 'database_tls']);
  assert.equal(hostedFoundryReadinessReason(new Error('private driver text')), 'prerequisite_failed');
});
