import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { rootCertificates } from 'node:tls';
import test from 'node:test';
import { openTestDatabase, testDatabaseUrl } from '../scripts/ncap-test-database.mjs';

const target = 'postgres://postgres.sbgfuanxiqepcoboxzcl:synthetic@aws-0-us-east-1.pooler.supabase.com:5432/postgres';

test('only verify-full and the pinned certificate path reach pg', () => {
  const url = new URL(testDatabaseUrl(target + '?sslmode=disable&sslrootcert=other&host=other&ssl=no-verify#fragment', '/tmp/test ca.pem'));
  assert.deepEqual([...url.searchParams], [['sslmode', 'verify-full'], ['sslrootcert', '/tmp/test ca.pem']]);
  assert.equal(url.hash, '');
});

test('reject other databases, projects, ports and missing credentials or CA', () => {
  for (const value of ['sbgfuanxiqepcoboxzcl','5432','aws-0','/postgres','postgres:']) {
    assert.throws(() => testDatabaseUrl(target.replace(value, 'wrong'), '/tmp/test.pem'));
  }
  assert.throws(() => testDatabaseUrl(target.replace(':synthetic', ''), '/tmp/test.pem'));
  assert.throws(() => testDatabaseUrl(target, ''));
});

test('reject an unavailable, malformed or valid but unpinned CA without fallback', async () => {
  await assert.rejects(openTestDatabase(target, async () => new Response('', { status: 503 })), /download failed/);
  await assert.rejects(openTestDatabase(target, async () => new Response('invalid')));
  await assert.rejects(openTestDatabase(target, async (url, options) => {
    assert.equal(new URL(url).protocol, 'https:');
    assert.equal(options.redirect, 'error');
    return new Response(rootCertificates[0]);
  }), /Unexpected Supabase CA/);
});

test('catalog probe uses the same Test connection without provider access', async () => {
  const read = path => readFile(new URL(path, import.meta.url), 'utf8');
  const [probe, canary, workflow] = await Promise.all([
    read('../scripts/ncap-database-readiness.mjs'),
    read('../scripts/ncap-live-chat-canary.mjs'),
    read('../../.github/workflows/openai-api-key-readiness.yml'),
  ]);
  for (const source of [probe, canary]) {
    assert.match(source, /await openTestDatabase\(process.env.SUPABASE_SESSION_DATABASE_URL\)/);
    assert.match(source, /await database\?\.cleanup\(\)/);
  }
  assert.doesNotMatch(probe, /openai|responses\.create|\b(?:insert|update|delete|call)\b/i);
  const job = workflow.split('  ncap-database:')[1].split('  ncap-hosted:')[0];
  assert.match(job, /inputs.mode == 'ncap-database-readiness'/);
  assert.match(job, /node scripts\/ncap-database-readiness.mjs/);
  assert.doesNotMatch(job, /OPENAI_|id-token:|ncap-live-chat-canary/);
});
