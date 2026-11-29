import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';

const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
if (process.env.GITHUB_ACTIONS !== 'true'
  || process.env.GITHUB_REPOSITORY !== 'jlhogarth/CoMind'
  || process.env.GITHUB_EVENT_NAME !== 'pull_request'
  || process.env.GITHUB_HEAD_REF !== 'issue-592-rdep-001-research-first-build'
  || event.pull_request?.number !== 593
  || event.pull_request?.head?.repo?.full_name !== 'jlhogarth/CoMind') {
  throw new Error('CONSUMER_ENTRY_DENIED');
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
  ssl: { rejectUnauthorized: true }, max: 1,
  connectionTimeoutMillis: 10000, statement_timeout: 15000,
  application_name: 'rdep-001-consumer-verify',
});
const client = await pool.connect();
try {
  await client.query('BEGIN READ ONLY');
  await client.query('SET LOCAL ROLE comind_research_operator');
  const result = await client.query(`
    SELECT s.id::text AS session_id, s.status, s.projection_status,
      r.ref_id::text AS ref_id, r.document_identifier AS doi,
      l.id::text AS link_id, l.external_id,
      l.metadata->>'capture_mode' AS capture_mode,
      (SELECT count(*)::integer FROM comind_pm.pm_links x
       WHERE x.project_id=s.project_id AND x.external_id=r.document_identifier
         AND x.metadata->>'producer'='RDEP-001') AS delivery_count
    FROM comind_pm.pm_research_sessions s
    JOIN comind.cm_research_refs r ON r.research_session_id=s.id
    JOIN comind_pm.pm_links l ON l.id=r.source_link_id
    WHERE s.project_id=$1::uuid AND s.session_key=$2
  `, ['ff0189b5-6733-4ef9-b6ed-e9729c3cd54f', 'RDEP-001-CROSSREF-20261129']);
  assert.equal(result.rows.length, 1);
  const row = result.rows[0];
  assert.equal(row.doi, '10.23939/acps2022.02.083');
  assert.equal(row.external_id, row.doi);
  assert.equal(row.ref_id, 'cae28e7f-00d7-443e-bebe-f80e7ac9ec72');
  assert.equal(row.status, 'complete');
  assert.equal(row.projection_status, 'synced');
  assert.equal(row.capture_mode, 'write_through');
  assert.equal(row.delivery_count, 1);
  await client.query('COMMIT');
  process.stdout.write(JSON.stringify({
    receipt: 'RDEP-001_PM_CONSUMER_ACK',
    doi: row.doi, refId: row.ref_id, consumerLinkId: row.link_id,
    deliveryCount: row.delivery_count, sessionStatus: row.status,
  }) + '\n');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
