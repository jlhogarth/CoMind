import { readFileSync } from 'node:fs';
import { Pool } from 'pg';

// Existing PR-only Test boundary shared by producer and independent consumer.
export function openRdepHostedTestContext({ readOnly = false } = {}) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_REPOSITORY !== 'jlhogarth/CoMind'
      || process.env.GITHUB_EVENT_NAME !== 'pull_request'
      || process.env.GITHUB_HEAD_REF !== 'issue-592-rdep-001-research-first-build'
      || event.pull_request?.number !== 593
      || event.pull_request?.head?.repo?.full_name !== 'jlhogarth/CoMind') throw new Error('HOSTED_ENTRY_DENIED');
  const raw = process.env.SUPABASE_SESSION_DATABASE_URL;
  if (!raw) throw new Error('TEST_DATABASE_SECRET_ABSENT');
  const u = new URL(raw);
  if (!['postgres:', 'postgresql:'].includes(u.protocol) || u.hostname !== 'aws-0-us-east-1.pooler.supabase.com'
      || u.port !== '5432' || decodeURIComponent(u.username) !== 'postgres.sbgfuanxiqepcoboxzcl'
      || decodeURIComponent(u.pathname) !== '/postgres' || !u.password) throw new Error('TEST_DATABASE_IDENTITY_DENIED');
  const pool = new Pool({ host: u.hostname, port: 5432, user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password), database: 'postgres', ssl: { rejectUnauthorized: true }, max: 2,
    connectionTimeoutMillis: 10000, statement_timeout: 15000, application_name: 'rdep-001-hosted-proof' });
  const scopedQuery = async (sql, params = []) => {
    const client = await pool.connect(); let discard = false;
    try {
      await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
      await client.query('SET LOCAL ROLE comind_research_operator');
      const result = await client.query(sql, params);
      await client.query('COMMIT');
      return { rows: result.rows };
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { discard = true; }
      throw error;
    } finally { client.release(discard); }
  };
  return { event, pool, scopedQuery };
}
