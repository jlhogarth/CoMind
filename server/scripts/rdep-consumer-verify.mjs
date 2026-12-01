import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';

const { pool } = openRdepHostedTestContext({ readOnly: true });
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
  const newSource = await client.query(`SELECT s.status,s.projection_status,s.notes->'rdepNewSourceProof' AS proof,
      r.ref_id,r.document_identifier,r.source_kind,r.authority_level,r.metadata->>'provider_type' AS provider_type,
      l.id AS link_id,l.external_id,l.metadata->>'capture_mode' AS capture_mode,
      (SELECT count(*)::int FROM comind.cm_research_refs x WHERE lower(x.document_identifier)=r.document_identifier) AS ref_count,
      (SELECT count(*)::int FROM comind_pm.pm_links x WHERE x.project_id=s.project_id AND x.external_id=r.document_identifier
        AND x.metadata->>'producer'='RDEP-001') AS delivery_count
    FROM comind_pm.pm_research_sessions s JOIN comind.cm_research_refs r ON r.research_session_id=s.id
    JOIN comind_pm.pm_links l ON l.id=r.source_link_id
    WHERE s.project_id=$1::uuid AND s.session_key=$2`,
    ['ff0189b5-6733-4ef9-b6ed-e9729c3cd54f','RDEP-001-CROSSREF-20261130-NEW-SOURCE-CACHED']);
  assert.equal(newSource.rows.length, 1);
  const received = newSource.rows[0];
  assert.equal(received.document_identifier, '10.62973/24-032r1');
  assert.equal(received.external_id, received.document_identifier);
  assert.equal(received.proof?.baselineRefCount, 0);
  assert.equal(received.proof?.createdWorkers, 1); assert.equal(received.proof?.replayedWorkers, 1);
  assert.equal(received.proof?.initialAbsentReads, 2); assert.equal(received.proof?.distinctWorkers, 2);
  assert.equal(received.proof?.refId, received.ref_id);
  assert.match(received.proof?.cacheDigest,/^[0-9a-f]{64}$/);
  assert.equal(createHash('sha256').update(received.proof.providerCacheRaw).digest('hex'),received.proof.cacheDigest);
  const cached=JSON.parse(received.proof.providerCacheRaw);
  assert.equal(cached.body.message.items[2].DOI,received.document_identifier);
  assert.equal(cached.body.message.items[2].type,'standard');
  assert.equal(received.source_kind,'standard'); assert.equal(received.provider_type,'standard');
  assert.equal(received.authority_level,'unverified');
  assert.ok(received.proof.providerRequests>=1 && received.proof.providerRequests<=2);
  assert.equal(received.status, 'complete'); assert.equal(received.projection_status, 'synced');
  assert.equal(received.capture_mode, 'write_through');
  assert.equal(received.ref_count, 1); assert.equal(received.delivery_count, 1);
  const partialRead=await client.query(`SELECT s.status,s.notes,r.ref_id,r.document_identifier
    FROM comind_pm.pm_research_sessions s JOIN comind.cm_research_refs r ON r.research_session_id=s.id
    WHERE s.project_id=$1::uuid AND s.session_key=$2`,
    ['ff0189b5-6733-4ef9-b6ed-e9729c3cd54f','RDEP-001-CROSSREF-20261130-NEW-SOURCE']);
  assert.equal(partialRead.rows.length,1);
  assert.equal(partialRead.rows[0].status,'complete');
  assert.equal(partialRead.rows[0].document_identifier,'10.21275/sr24720035729');
  assert.equal(partialRead.rows[0].notes?.rdepPartialRecovery?.concurrentAcceptance,false);
  assert.equal(partialRead.rows[0].notes?.rdepPartialRecovered?.originalConcurrencyAccepted,false);
  assert.equal(partialRead.rows[0].notes?.rdepPartialRecovered?.refId,partialRead.rows[0].ref_id);
  // Independently decode page bytes, lineage and metadata cardinality rather
  // than trusting producer summaries or invoking the producer's verifier.
  const paged=await client.query(`SELECT status,projection_status,notes->'rdepPagination' AS checkpoint,notes->'rdepPaginationRelevance' AS relevance
    FROM comind_pm.pm_research_sessions WHERE project_id=$1::uuid AND session_key=$2`,
    ['ff0189b5-6733-4ef9-b6ed-e9729c3cd54f','RDEP-001-CROSSREF-PAGES-20261130']);
  assert.equal(paged.rows.length,1);
  const pages=paged.rows[0].checkpoint;
  assert.equal(pages.version,1);assert.equal(pages.complete,true);assert.equal(pages.sourceIngestionAccepted,false);
  assert.equal(pages.pages.length,2);
  let expectedCursor='*';const discovered=[];const pageFrames=[];
  for(const [ordinal,p]of pages.pages.entries()) {
    assert.equal(createHash('sha256').update(p.raw).digest('hex'),p.digest);
    const frame=JSON.parse(p.raw);pageFrames.push(frame);
    assert.equal(frame.ordinal,ordinal);assert.equal(frame.requestCursor,expectedCursor);
    const url=new URL(frame.url);assert.equal(url.origin+url.pathname,'https://api.crossref.org/works');
    assert.equal(url.searchParams.get('query'),'durable workflows interruption recovery asynchronous agent messaging');
    assert.equal(url.searchParams.get('rows'),'2');assert.equal(url.searchParams.get('select'),'DOI,title,publisher,type');
    assert.equal(url.searchParams.get('filter'),'type:journal-article');
    assert.equal(url.searchParams.get('cursor'),expectedCursor);
    assert.equal(frame.rights,'unknown_metadata_only');assert.equal(frame.items.length,2);
    for(const item of frame.items){assert.deepEqual(Object.keys(item).sort(),['DOI','publisher','title','type']);
      assert.match(item.DOI,/^10\.\d{4,9}\//);assert.ok(Array.isArray(item.title)&&typeof item.title[0]==='string');
      assert.ok(['standard','journal-article','proceedings-article'].includes(item.type));discovered.push(item.DOI);}
    assert.equal(typeof frame.nextCursor,'string');expectedCursor=frame.nextCursor;
  }
  assert.equal(new Set(discovered).size,4);
  const relevance=paged.rows[0].relevance;
  assert.equal(relevance.policyVersion,1);assert.equal(relevance.method,'title_cue_screen_not_scientific_review');
  assert.deepEqual(relevance.checkpointDigests,pages.pages.map(p=>p.digest));
  assert.equal(relevance.automaticIngestionAllowed,false);assert.equal(relevance.verifiedScientificClaims,0);
  assert.match(relevance.producer.head,/^[0-9a-f]{40}$/);assert.match(relevance.producer.runId,/^\d+$/);
  assert.deepEqual([...relevance.matchingDois,...relevance.nonMatchingDois].sort(),[...new Set(discovered)].sort());
  assert.ok(paged.rows[0].status==='open'&&paged.rows[0].projection_status==='pending'
    ||paged.rows[0].status==='complete'&&paged.rows[0].projection_status==='synced');
  const thirdDoi = await client.query(`
    SELECT s.id::text AS session_id,s.status,s.projection_status,
      s.notes->'rdepThirdSourceAcceptance' AS acceptance,
      r.ref_id::text AS ref_id,r.document_identifier,r.title,r.source_kind,
      r.authority_level,r.lifecycle_status,
      r.metadata->>'rights' AS rights,
      r.metadata->>'scientific_efficacy' AS scientific_efficacy,
      r.metadata->>'publisher_page_displays_doi' AS publisher_page_displays_doi,
      l.id::text AS link_id,l.external_id,l.metadata->>'source_ref_id' AS linked_ref,
      l.metadata->>'capture_mode' AS capture_mode,
      (SELECT count(*)::int FROM comind.cm_research_refs x
        WHERE lower(x.document_identifier)=lower(r.document_identifier)) AS ref_count,
      (SELECT count(*)::int FROM comind_pm.pm_links x
        WHERE x.project_id=s.project_id AND x.external_id=r.document_identifier
          AND x.metadata->>'producer'='RDEP-001') AS delivery_count
    FROM comind_pm.pm_research_sessions s
    JOIN comind.cm_research_refs r ON r.research_session_id=s.id
    JOIN comind_pm.pm_links l ON l.id=r.source_link_id
    WHERE s.project_id=$1::uuid AND s.session_key=$2`,
    ['ff0189b5-6733-4ef9-b6ed-e9729c3cd54f','RDEP-001-THIRD-DOI-REVIEW-20261130']);
  assert.equal(thirdDoi.rows.length,1);
  const third=thirdDoi.rows[0];
  assert.equal(third.session_id,'e3f09879-5eae-487b-8694-e35732b80796');
  assert.equal(third.ref_id,'19837e46-c41c-4b1f-93a0-f543d8490326');
  assert.equal(third.link_id,'1890d71f-d35e-4946-8122-d5f00a54b306');
  assert.equal(third.linked_ref,third.ref_id);
  assert.equal(third.document_identifier,'10.3724/sp.j.1087.2009.02312');
  assert.equal(third.external_id,third.document_identifier);
  assert.equal(third.title,'Design of service-oriented asynchronous messaging middleware');
  assert.equal(third.source_kind,'paper');
  assert.equal(third.authority_level,'unverified');
  assert.equal(third.lifecycle_status,'candidate');
  assert.equal(third.rights,'unknown_metadata_only');
  assert.equal(third.scientific_efficacy,'unverified');
  assert.equal(third.publisher_page_displays_doi,'false');
  assert.equal(third.status,'complete');
  assert.equal(third.projection_status,'synced');
  assert.equal(third.capture_mode,'write_through');
  assert.equal(third.ref_count,1);
  assert.equal(third.delivery_count,1);
  assert.equal(third.acceptance?.candidateOnly,true);
  assert.equal(third.acceptance?.workRightsVerified,false);
  assert.equal(third.acceptance?.scientificEfficacyVerified,false);
  assert.equal(third.acceptance?.oneCanonicalAndOneDeliveryReadback,true);
  await client.query('COMMIT');
  process.stdout.write(JSON.stringify({
    receipt: 'RDEP-001_PM_CONSUMER_ACK',
    doi: row.doi, refId: row.ref_id, consumerLinkId: row.link_id,
    deliveryCount: row.delivery_count, sessionStatus: row.status,
  }) + '\n');
  process.stdout.write(JSON.stringify({ receipt: 'RDEP-001_NEW_SOURCE_PM_CONSUMER_ACK',
    doi: received.document_identifier, refId: received.ref_id, consumerLinkId: received.link_id,
    sourceProofRunId: received.proof.runId, sourceProofHead: received.proof.head,
    deliveryCount: 1, canonicalRefCount: 1, sessionStatus: received.status }) + '\n');
  process.stdout.write(JSON.stringify({receipt:'RDEP-001_THIRD_DOI_CANDIDATE_CONSUMER_ACK',
    doi:third.document_identifier,refId:third.ref_id,consumerLinkId:third.link_id,
    canonicalRefCount:third.ref_count,deliveryCount:third.delivery_count,
    sessionStatus:third.status,projectionStatus:third.projection_status,
    lifecycleStatus:third.lifecycle_status,authorityLevel:third.authority_level,
    rights:third.rights,scientificEfficacyVerified:false})+'\n');
  process.stdout.write(JSON.stringify({receipt:'RDEP-001_PAGINATION_CONSUMER_ACK',pageCount:2,uniqueMetadataCount:4,
    originalProducer:pageFrames[0].producer,digests:pages.pages.map(p=>p.digest),
    sessionStatus:paged.rows[0].status,projectionStatus:paged.rows[0].projection_status,sourceIngestionAccepted:false,
    matchingTitleCues:relevance.matchingDois.length,nonMatchingTitles:relevance.nonMatchingDois.length,
    automaticIngestionAllowed:false,verifiedScientificClaims:0})+'\n');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
