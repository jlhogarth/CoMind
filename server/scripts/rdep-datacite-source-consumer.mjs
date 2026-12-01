import assert from 'node:assert/strict';
import {openRdepHostedTestContext} from './rdep-hosted-context.mjs';
import {readDataCiteReceipt,DATACITE_SESSION_KEY} from '../src/research-department/datacite-live.mjs';

const {pool,scopedQuery}=openRdepHostedTestContext({readOnly:true});
try {
  const {session,receipt}=await readDataCiteReceipt({queryFn:scopedQuery});
  assert.equal(session.status,'complete');
  assert.equal(session.projection_status,'synced');
  assert.ok(receipt);
  const frame=JSON.parse(receipt.raw);
  assert.equal(frame.records.length,2);
  assert.ok(frame.records.some(r=>r.document_identifier==='10.25968/opus-864'));
  const {rows}=await scopedQuery(`SELECT r.ref_id,r.document_identifier,r.authority_level,r.lifecycle_status,
    r.metadata AS ref_metadata,l.metadata AS delivery_metadata,l.external_id,
    s.status AS session_status,s.projection_status
    FROM comind.cm_research_refs r
    JOIN comind_pm.pm_research_sessions s ON s.id=r.research_session_id
    JOIN comind_pm.pm_links l ON l.project_id=s.project_id AND l.metadata->>'source_ref_id'=r.ref_id::text
    WHERE s.session_key=$1 AND r.document_identifier='10.25968/opus-864'`,[DATACITE_SESSION_KEY]);
  assert.equal(rows.length,1);
  const r=rows[0];
  assert.equal(r.document_identifier,r.external_id);
  assert.equal(r.authority_level,'unverified');
  assert.equal(r.lifecycle_status,'candidate');
  assert.equal(r.session_status,'complete');
  assert.equal(r.projection_status,'synced');
  assert.equal(r.ref_metadata.source_digest,receipt.digest);
  assert.equal(r.delivery_metadata.source_digest,receipt.digest);
  assert.equal(r.ref_metadata.repository_doi,'10.25968/opus-864');
  assert.equal(r.ref_metadata.distinct_article_doi,'10.2498/cit.1002091');
  assert.equal(r.ref_metadata.linked_work_rights,'CC_BY_ND_4_0_displayed');
  assert.equal(r.ref_metadata.scientific_efficacy,'unverified');
  assert.equal(r.ref_metadata.automatic_ingestion_allowed,false);
  assert.equal(r.delivery_metadata.automatic_ingestion_allowed,false);
  process.stdout.write(JSON.stringify({receipt:'RDEP-001_DATACITE_SOURCE_BINDING_ACK',sessionKey:DATACITE_SESSION_KEY,
    originalProducer:receipt.producer,digest:receipt.digest,providerRecords:frame.records.length,
    canonicalCandidates:1,deliveryLinks:1,distinctArticleDoi:'10.2498/cit.1002091',
    providerRequests:0,automaticIngestionAllowed:false,verifiedScientificClaims:0})+'\n');
}finally{await pool.end();}
