import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Same Supabase CA and SHA-256 pin as the #632 Test ledger probe.
// Scope trust to this pg connection. Never extend global Node or OpenAI trust.
const caUrl = 'https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt';
const pin = '807025AD50D4ED219D2C9C7D299C004F824EB00CF7F65AFEF607D07B72E6CAFA';

export function testDatabaseUrl(raw, caPath) {
  const db = new URL(raw);
  assert.ok(['postgres:', 'postgresql:'].includes(db.protocol));
  assert.equal(db.hostname, 'aws-0-us-east-1.pooler.supabase.com');
  assert.equal(db.port, '5432');
  assert.equal(db.username, 'postgres.sbgfuanxiqepcoboxzcl');
  assert.equal(db.pathname, '/postgres');
  assert.ok(db.password && caPath);
  db.hash = '';
  db.search = '?sslmode=verify-full';
  db.searchParams.set('sslrootcert', caPath);
  return db.href;
}

export async function openTestDatabase(raw, download = fetch) {
  const response = await download(caUrl, { redirect: 'error', signal: AbortSignal.timeout(10000) });
  assert.ok(response.ok, 'Supabase CA download failed');
  const cert = new X509Certificate(await response.text());
  assert.equal(cert.fingerprint256.replaceAll(':', ''), pin, 'Unexpected Supabase CA');
  assert.ok(cert.ca);
  const dir = await mkdtemp(join(tmpdir(), 'ncap-ca-'));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const path = join(dir, 'root.crt');
    // Serialize only the pinned certificate, even if the download contains a bundle.
    await writeFile(path, cert.toString(), { mode: 0o600, flag: 'wx' });
    return { url: testDatabaseUrl(raw, path), cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

// The Fastify onClose hook and the script's startup-failure fallback share
// one shutdown, including a rejected shutdown. Never retry pg.Pool.end().
export function closePoolOnce(end) {
  let closing;
  return () => closing ??= Promise.resolve().then(() => end());
}
