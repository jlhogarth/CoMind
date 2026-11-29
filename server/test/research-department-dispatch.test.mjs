import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acquirePublicMetadata, authorizePublicDispatch, PUBLIC_QUESTION } from '../src/research-department/public-acquisition.mjs';

const request = { classification: 'public', question: PUBLIC_QUESTION };
const provider = { id: 'crossref', endpoint: 'https://api.crossref.org/works', mode: 'FREE_ONLY',
  authorization_state: 'active', incremental_cost_usd: '0.000000', paid_fallback: false,
  free_entitlement_verified: true, terms_evidence_url: 'https://www.crossref.org/documentation/retrieve-metadata/rest-api/',
  entitlement_evidence_url: 'https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/',
  verified_at: '2026-11-28T00:00:00Z', review_due_at: '2026-12-05T00:00:00Z' };
const now = new Date('2026-11-29T00:00:00Z');
const item = { DOI: '10.1000/test', title: ['Public title'], publisher: 'Publisher',
  URL: 'https://api.crossref.org/other' };

function providerSql(profile = provider) {
  return async statement => {
    assert.match(statement, /FROM comind.cm_research_providers/);
    return { rows: profile ? [profile] : [] };
  };
}

test('dispatch rejects private content and untrusted caller profile before network', async () => {
  const denied = [
    { ...request, question: 'CoMind private memory algorithm' },
    { ...request, classification: 'proprietary' },
    { ...request, attachments: ['secret'] },
    { ...request, metadata: { internal: true } },
    { ...request, provider: { free_entitlement_verified: true } },
  ];
  let dispatched = 0;
  for (const input of denied) {
    await assert.rejects(acquirePublicMetadata({ request: input, now,
      fetchFn: async () => { dispatched++; },
      queryFn: providerSql() }), { code: 'DISCLOSURE_DENIED' });
  }
  assert.equal(dispatched, 0);
});

test('database profile must be active, current and verified free-only', async () => {
  const denied = [
    [null, 'PROVIDER_UNAUTHORIZED'],
    [{ ...provider, endpoint: 'https://api.crossref.org/not-works' }, 'PROVIDER_UNAUTHORIZED'],
    [{ ...provider, authorization_state: 'suspended' }, 'PROVIDER_UNAUTHORIZED'],
    [{ ...provider, authorization_state: 'revoked' }, 'PROVIDER_UNAUTHORIZED'],
    [{ ...provider, incremental_cost_usd: null }, 'COST_UNVERIFIED'],
    [{ ...provider, incremental_cost_usd: '0.01' }, 'COST_UNVERIFIED'],
    [{ ...provider, paid_fallback: true }, 'COST_UNVERIFIED'],
    [{ ...provider, free_entitlement_verified: false }, 'COST_UNVERIFIED'],
    [{ ...provider, review_due_at: '2026-11-01T00:00:00Z' }, 'ENTITLEMENT_STALE'],
  ];
  let dispatched = 0;
  for (const [profile, code] of denied) {
    await assert.rejects(acquirePublicMetadata({ request, now,
      fetchFn: async () => { dispatched++; },
      queryFn: providerSql(profile) }), { code });
  }
  assert.equal(dispatched, 0);
});

test('public metadata enters canonical reference once with independent readback and replay', async () => {
  const rows = [];
  const sql = async (statement, params) => {
    if (statement.includes('FROM comind.cm_research_providers')) return { rows: [provider] };
    if (statement.startsWith('INSERT')) {
      assert.match(statement, /ON CONFLICT DO NOTHING/);
      const row = { ref_id: 'f23b70cb-4b58-45d1-8848-997438dd4425', title: params[0], document_identifier: params[2] };
      rows.push(row);
      assert.equal(JSON.parse(params[7]).rights, 'unknown_metadata_only');
      assert.equal(JSON.parse(params[7]).provider_reference, 'https://api.crossref.org/works/10.1000%2Ftest');
      return { rows: [row] };
    }
    if (statement.includes('WHERE ref_id=')) return { rows: rows.filter(r => r.ref_id === params[0]) };
    return { rows: rows.filter(r => r.document_identifier === params[0]) };
  };
  const fetchFn = async url => {
    assert.equal(url.hostname, 'api.crossref.org');
    assert.equal(url.searchParams.get('query'), PUBLIC_QUESTION);
    return { ok: true, json: async () => ({ message: { items: [item] } }) };
  };
  const first = await acquirePublicMetadata({ request, fetchFn, queryFn: sql, now });
  const second = await acquirePublicMetadata({ request, fetchFn, queryFn: sql, now });
  assert.equal(first.readbackVerified, true);
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(rows.length, 1);
  assert.equal(first.evidenceId, second.evidenceId);
});

test('conflict-safe insert reads winner after another worker inserts same DOI', async () => {
  const winner = { ref_id: 'a40c73e3-f866-4b8c-b36b-98fbb2cd4b19',
    document_identifier: '10.1000/test', title: 'Public title' };
  let identityReads = 0;
  const sql = async statement => {
    if (statement.includes('FROM comind.cm_research_providers')) return { rows: [provider] };
    if (statement.startsWith('INSERT')) return { rows: [] };
    if (statement.includes('WHERE ref_id=')) return { rows: [winner] };
    identityReads++;
    return { rows: identityReads === 1 ? [] : [winner] };
  };
  const result = await acquirePublicMetadata({ request, queryFn: sql, now,
    fetchFn: async () => ({ ok: true, json: async () => ({ message: { items: [item] } }) }) });
  assert.equal(result.duplicate, true);
  assert.equal(result.refId, winner.ref_id);
});

test('invalid provider metadata, collision and failed readback do not report ingestion', async () => {
  const invalidSql = async statement => statement.includes('FROM comind.cm_research_providers')
    ? { rows: [provider] } : { rows: [] };
  await assert.rejects(acquirePublicMetadata({ request, now, queryFn: invalidSql,
    fetchFn: async () => ({ ok: true, json: async () => ({ message: { items: [{ title: ['No DOI'] }] } }) }) }),
  { code: 'INVALID_PROVIDER_METADATA' });
  let identityReads = 0;
  const collisionSql = async statement => {
    if (statement.includes('FROM comind.cm_research_providers')) return { rows: [provider] };
    if (statement.startsWith('INSERT')) return { rows: [] };
    if (statement.includes('WHERE ref_id=')) return { rows: [] };
    identityReads++;
    return { rows: identityReads === 1 ? [] : [{ ref_id: 'id1' }, { ref_id: 'id2' }] };
  };
  await assert.rejects(acquirePublicMetadata({ request, now, queryFn: collisionSql,
    fetchFn: async () => ({ ok: true, json: async () => ({ message: { items: [item] } }) }) }),
  { code: 'IDENTITY_COLLISION' });
  const readbackSql = async statement => {
    if (statement.includes('FROM comind.cm_research_providers')) return { rows: [provider] };
    if (statement.startsWith('INSERT')) return { rows: [{ ref_id: 'id' }] };
    if (statement.includes('WHERE ref_id=')) return { rows: [] };
    return { rows: [{ ref_id: 'id', document_identifier: '10.1000/test' }] };
  };
  await assert.rejects(acquirePublicMetadata({ request, now, queryFn: readbackSql,
    fetchFn: async () => ({ ok: true, json: async () => ({ message: { items: [item] } }) }) }),
  { code: 'READBACK_MISMATCH' });
});

test('valid dispatch URL carries only the approved public question', () => {
  const url = authorizePublicDispatch(request, provider, now);
  assert.equal(url.searchParams.get('query'), PUBLIC_QUESTION);
  assert.equal([...url.searchParams.keys()].join(','), 'query,rows');
});
