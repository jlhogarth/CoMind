import assert from 'node:assert/strict';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { acquirePublicMetadata, PUBLIC_QUESTION } from '../src/research-department/public-acquisition.mjs';

const EXPECTED_DOI = '10.23939/acps2022.02.083';
const EXPECTED_REF = 'cae28e7f-00d7-443e-bebe-f80e7ac9ec72';
const EXPECTED_PROJECT = 'ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const phase = process.argv[2];
if (!['interrupt', 'resume'].includes(phase)) throw new Error('RDEP_PHASE_DENIED');

const { pool, scopedQuery } = openRdepHostedTestContext();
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
    queryFn: scopedQuery, fetchFn: guardedFetch, captureSessionKey: 'RDEP-001-CROSSREF-20261129',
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
