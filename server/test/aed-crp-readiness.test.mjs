import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { registerHostedHealthRoutes } from '../dist/return-protocol/hosted-test-host.js';

// Synthetic principals exercise the same project/expiry boundary as authentication.
const owner = { id: 'test-owner', token: 'a'.repeat(32), projects: ['COMIND'], expiresAt: '2026-11-30T00:00:00Z' };
async function probe(principals, checkDatabase = async () => true) {
  const app = Fastify();
  registerHostedHealthRoutes(app, { loadPrincipals: async () => principals, checkDatabase, now: () => Date.parse('2026-11-29T23:00:00Z') });
  try { return await app.inject('/ready'); } finally { await app.close(); }
}

test('expired, disabled and wrong-project credentials cannot report ready', async () => {
  for (const principal of [{ ...owner, expiresAt: '2026-11-24T07:54:10.938Z' }, { ...owner, disabled: true }, { ...owner, projects: ['OTHER'] }]) {
    const result = await probe([principal]);
    assert.equal(result.statusCode, 503);
    assert.equal(result.json().reason, 'usable_principal_unavailable');
    assert.ok(!result.body.includes(owner.token));
  }
});

test('usable principal still requires database availability', async () => {
  assert.equal((await probe([owner])).statusCode, 200);
  assert.equal((await probe([owner], async () => { throw Error('database unavailable'); })).statusCode, 503);
});

test('expiry is evaluated on every request while liveness remains available', async () => {
  let now = Date.parse(owner.expiresAt) - 1;
  const app = Fastify();
  registerHostedHealthRoutes(app, { loadPrincipals: async () => [owner], checkDatabase: async () => true, now: () => now });
  try {
    assert.equal((await app.inject('/ready')).statusCode, 200);
    now += 1;
    assert.equal((await app.inject('/ready')).statusCode, 503);
    assert.equal((await app.inject('/live')).statusCode, 200);
  } finally { await app.close(); }
});
