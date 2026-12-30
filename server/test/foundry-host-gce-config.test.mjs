import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hostedFoundryConfiguration } from '../dist/aed-temporal/foundry-host-config.js';

const now = Date.parse('2026-12-30T04:00:00Z');
const uid = '11111111-2222-3333-4444-555555555555';
const syntheticKey = 'a'.repeat(32);
const metadata = {
  project: 'comind-518105', instance: 'comind-foundry-569-test', instanceId: '123456789',
  zone: 'projects/522091904893/zones/us-central1-a',
  machineType: 'projects/522091904893/machineTypes/e2-micro',
  serviceAccount: 'comind-foundry-569-test@comind-518105.iam.gserviceaccount.com', revision: 'a'.repeat(40),
};
const binding = {
  taskId: uid, projectId: uid, profileId: uid, authorizationDecisionId: uid, grantId: uid,
  supabaseProjectRef: 'fixtureisolated12345', headSha: metadata.revision, baseSha: 'b'.repeat(40),
  targetRef: 'synthetic:issue569:hosted:' + syntheticKey, capabilityCode: 'foundry.test.issue569.hosted.' + syntheticKey,
};
const env = {
  FOUNDRY_HOST_PROVIDER: 'gce', FOUNDRY_HOST_TEST_ONLY: 'true', FOUNDRY_HOST_TEST_ENABLED: 'true',
  FOUNDRY_HOST_ALLOW_PAID_MODELS: 'false', FOUNDRY_HOST_EXPECTED_GCE_INSTANCE_ID: metadata.instanceId,
  FOUNDRY_HOST_BINDING: JSON.stringify(binding), FOUNDRY_HOST_TEMPORAL_ADDRESS: '127.0.0.1:7233',
  FOUNDRY_HOST_TEST_STOP_AT: '2026-12-30T04:02:00Z', FOUNDRY_HOST_DB_PASSWORD: 'isolated-test-value',
  FOUNDRY_HOST_DB_CA: '-----BEGIN CERTIFICATE-----',
};

test('Google accepts only the expected e2-micro Test metadata and loopback endpoint', () => {
  assert.equal(hostedFoundryConfiguration(env, now, metadata).binding.taskId, uid);
  assert.throws(() => hostedFoundryConfiguration(env, now), /verified dedicated Google/);
  for (const field of ['project', 'instance', 'instanceId', 'zone', 'machineType', 'serviceAccount']) {
    assert.throws(() => hostedFoundryConfiguration(env, now, { ...metadata, [field]: 'different' }), /verified dedicated Google/);
  }
  assert.throws(() => hostedFoundryConfiguration(env, now, { ...metadata, revision: 'c'.repeat(40) }), /revision/);
  assert.throws(() => hostedFoundryConfiguration({ ...env, FOUNDRY_HOST_TEMPORAL_ADDRESS: '0.0.0.0:7233' }, now, metadata), /private/);
  assert.throws(() => hostedFoundryConfiguration({ ...env, OPENAI_API_KEY: 'isolated-test-value' }, now, metadata), /verified dedicated Google/);
  assert.throws(() => hostedFoundryConfiguration(env, Date.parse(env.FOUNDRY_HOST_TEST_STOP_AT), metadata), /cutoff/);
});

test('Google Temporal launcher rejects unbound startup before reading host metadata', () => {
  const script = fileURLToPath(new URL('../scripts/foundry-host-temporal.sh', import.meta.url));
  const result = spawnSync('bash', [script], {
    env: { PATH: process.env.PATH, FOUNDRY_HOST_PROVIDER: 'gce', FOUNDRY_HOST_TEST_ONLY: 'true' }, encoding: 'utf8',
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /exact Google Compute Engine Test instance and revision/);
});
