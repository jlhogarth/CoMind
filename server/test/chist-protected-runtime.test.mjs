import assert from 'node:assert/strict';
import test from 'node:test';
import { createProtectedArchiveChat } from '../lib/chist-protected-runtime.mjs';

const owner = '6f89eb0e-ecf2-4c5b-b801-73bd50fa73bb';
const origin = 'https://archive-chat.test';
const login = 'comind_chist_chat_test_login';
const source = {
  importId: '2aaf862e-669a-4adb-bd7a-e6b6777748f5',
  conversationId: 'local-fixture', selectedBranch: 'tip',
  topologyHash: '1'.repeat(64), sourceHash: '2'.repeat(64), archiveHash: '3'.repeat(64),
  certifiedAt: '2026-12-12T00:00:00Z',
};

function fixture() {
  const env = {
    CHIST_CHAT_TEST: 'enabled', CHIST_CHAT_TEST_ORIGIN: origin,
    CHIST_CHAT_TEST_DATABASE_URL: `postgresql://${login}:fixture@db.sbgfuanxiqepcoboxzcl.supabase.co:5432/postgres`,
    CHIST_CHAT_TEST_DATABASE_CA: '-----BEGIN CERTIFICATE-----',
    CHIST_CHAT_TEST_OWNER_ID: owner,
    CHIST_CHAT_TEST_SUPABASE_KEY: 'sb_publishable_fixture',
    CHIST_CHAT_TEST_EXPIRES_AT: new Date(Date.now() + 60_000).toISOString(),
  };
  return env;
}

test('protected archive runtime rejects unbounded or expired configuration before opening a pool', () => {
  for (const [name, value] of [
    ['CHIST_CHAT_TEST', 'off'],
    ['CHIST_CHAT_TEST_ORIGIN', 'http://localhost:3000'],
    ['CHIST_CHAT_TEST_DATABASE_URL', 'postgresql://postgres:fixture@db.sbgfuanxiqepcoboxzcl.supabase.co:5432/postgres'],
    ['CHIST_CHAT_TEST_SUPABASE_KEY', 'sb_secret_fixture'],
    ['CHIST_CHAT_TEST_EXPIRES_AT', '2020-01-01T00:00:00Z'],
  ]) {
    assert.throws(() => createProtectedArchiveChat({
      env: { ...fixture(), [name]: value },
      makePool: () => assert.fail('invalid configuration reached the pool'),
    }), /Invalid protected archive Chat Test binding/);
  }
});

test('verified owner reaches the guarded transaction while unrelated and anonymous requests do not', async t => {
  const log = [];
  let privileged = false;
  const app = createProtectedArchiveChat({
    env: fixture(),
    registerConversationRoutes: () => {},
    fetchUser: async (url, options) => {
      assert.equal(url, 'https://sbgfuanxiqepcoboxzcl.supabase.co/auth/v1/user');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.apikey, 'sb_publishable_fixture');
      log.push('auth');
      return Response.json({ id: options.headers.authorization === 'Bearer owner' ? owner : 'unrelated' });
    },
    makePool: options => {
      assert.equal(options.ssl.rejectUnauthorized, true);
      return {
        connect: async () => ({
          query: async sql => {
            if (sql.includes('FROM pg_catalog.pg_roles')) {
              log.push('role');
              return { rows: [{ current_role: login, rolname: login, rolcanlogin: true, privileged, has_memberships: false }] };
            }
            if (sql.includes('pg_advisory_xact_lock')) {
              log.push('lock');
              return { rows: [] };
            }
            if (sql.includes('read_history')) {
              log.push('history');
              return { rows: [] };
            }
            log.push(sql);
            return { rows: [] };
          },
          release: () => log.push('release'),
        }),
        end: async () => {},
      };
    },
  });
  t.after(() => app.close());
  const request = authorization => app.inject({
    method: 'POST', url: '/api/chist/chat',
    headers: authorization ? { origin, authorization } : { origin }, payload: { source },
  });
  assert.equal((await request()).statusCode, 404);
  assert.deepEqual(log.splice(0), []);
  assert.equal((await request('Bearer other')).statusCode, 404);
  assert.deepEqual(log.splice(0), ['auth']);
  assert.equal((await request('Bearer owner')).statusCode, 404);
  assert.deepEqual(log.splice(0), ['auth', 'BEGIN ISOLATION LEVEL READ COMMITTED', 'role', 'lock', 'history', 'ROLLBACK', 'release']);
  privileged = true;
  assert.equal((await request('Bearer owner')).statusCode, 503);
  assert.deepEqual(log, ['auth', 'BEGIN ISOLATION LEVEL READ COMMITTED', 'role', 'ROLLBACK', 'release']);
});
