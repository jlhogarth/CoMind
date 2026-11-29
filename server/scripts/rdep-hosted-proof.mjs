import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { acquirePublicMetadata, PUBLIC_QUESTION } from '../src/research-department/public-acquisition.mjs';

const EXPECTED_DOI = '10.23939/acps2022.02.083';
const EXPECTED_REF = 'cae28e7f-00d7-443e-bebe-f80e7ac9ec72';
const EXPECTED_PROJECT = 'ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const phase = process.argv[2];
if (!['interrupt', 'resume'].includes(phase)) throw new Error('RDEP_PHASE_DENIED');

const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
if (process.env.GITHUB_ACTIONS !== 'true'
  || process.env.GITHUB_REPOSITORY !== 'jlhogarth/CoMind'
  || process.env.GITHUB_EVENT_NAME !== 'pull_request'
  || process.env.GITHUB_HEAD_REF !== 'issue-592-rdep-001-research-first-build'
  || event.pull_request?.number !== 593
  || event.pull_request?.head?.repo?.full_name !== 'jlhogarth/CoMind') {
  throw new Error('HOSTED_ENTRY_DENIED');
}
const raw = process.env.SUPABASE_SESSION_DATABASE_URL;
if (!raw) throw new Error('TEST_DATABASE_SECRET_ABSENT');
const u = new URL(raw);
if (!['postgres:', 'postgresql:'].includes(u.protocol)
  || u.hostname !== 'aws-0-us-east-1.pooler.supabase.com'
  || u.port !== '5432'
  || decodeURIComponent(u.username) !== 'postgres.sbgfuanxiqepcoboxzcl'
  || decodeURIComponent(u.pathname) !== '/postgres'
  || !u.password) throw new Error('TEST_DATABASE_IDENTITY_DENIED');

const pool = new Pool({
  host: u.hostname, port: 5432, user: decodeURIComponent(u.username),
  password: decodeURIComponent(u.password), database: 'postgres',
  ssl: { rejectUnauthorized: true }, max: 2,
  connectionTimeoutMillis: 10000, statement_timeout: 15000,
  application_name: 'rdep-001-hosted-proof',
});
async function scopedQuery(sql, params = []) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE comind_research_operator');
    const result = await client.query(sql, params);
    await client.query('COMMIT');
    return { rows: result.rows };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
try {
  const identity = await scopedQuery(
    "SELECT current_user AS role, current_database() AS database, (SELECT project_key FROM comind_pm.pm_projects WHERE id=$1::uuid) AS project_key",
    [EXPECTED_PROJECT],
  );
  assert.equal(identity.rows[0]?.role, 'comind_research_operator');
  assert.equal(identity.rows[0]?.database, 'postgres');
  assert.equal(identity.rows[0]?.project_key, 'COMIND');
  const guardedFetch = async (url, options) => {
    const response = await fetch(url, options);
    if (!response.ok) return response;
    const body = await response.json();
    if (body?.message?.items?.[0]?.DOI?.toLowerCase() !== EXPECTED_DOI) {
      throw new Error('PROVIDER_RESULT_CHANGED');
    }
    return { ok: true, json: async () => body };
  };
  const result = await acquirePublicMetadata({
    request: { classification: 'public', question: PUBLIC_QUESTION },
    queryFn: scopedQuery, fetchFn: guardedFetch,
  });
  assert.equal(result.refId, EXPECTED_REF);
  assert.equal(result.doi, EXPECTED_DOI);
  assert.equal(result.readbackVerified, true);
  if (phase === 'interrupt') {
    // A separate process must recover from canonical state.
    process.stdout.write('RDEP-001 expected interruption after canonical readback\n');
    process.exitCode = 75;
  } else {
    const received = await scopedQuery(
      `SELECT r.ref_id::text AS ref_id, r.document_identifier AS doi,
         s.status, s.projection_status, l.id::text AS link_id,
         l.metadata->>'capture_mode' AS capture_mode,
         (SELECT count(*)::integer FROM comind_pm.pm_links x
          WHERE x.project_id=$2::uuid AND x.external_id=r.document_identifier
            AND x.metadata->>'producer'='RDEP-001') AS delivery_count
       FROM comind.cm_research_refs r
       JOIN comind_pm.pm_research_sessions s ON s.id=r.research_session_id
       JOIN comind_pm.pm_links l ON l.id=r.source_link_id
       WHERE r.ref_id=$1::uuid`,
      [EXPECTED_REF, EXPECTED_PROJECT],
    );
    assert.equal(received.rows.length, 1);
    const row = received.rows[0];
    assert.equal(row.doi, EXPECTED_DOI);
    assert.equal(row.status, 'complete');
    assert.equal(row.projection_status, 'synced');
    assert.equal(row.capture_mode, 'write_through');
    assert.equal(row.delivery_count, 1);
    process.stdout.write(JSON.stringify({
      proof: 'RDEP-001_HOSTED_RESUME',
      doi: row.doi, refId: row.ref_id, consumerLinkId: row.link_id,
      deliveryCount: row.delivery_count, status: row.status,
    }) + '\n');
  }
} finally {
  await pool.end();
}
