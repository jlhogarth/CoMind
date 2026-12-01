import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { readTopicalReceipt } from '../src/research-department/public-topical.mjs';
import { verifyPaginationCheckpoint,PAGE_SESSION_KEY } from '../src/research-department/public-pagination.mjs';
import { screenMetadataItemsV2 } from '../src/research-department/title-relevance-v2.mjs';

const {pool,scopedQuery}=openRdepHostedTestContext({readOnly:true});
try {
  const {session,receipt}=await readTopicalReceipt({queryFn:scopedQuery});
  assert.ok(receipt);
  assert.equal(session.status,'complete');assert.equal(session.projection_status,'synced');
  const topic=screenMetadataItemsV2(JSON.parse(receipt.raw).message.items);
  assert.equal(topic.length,3);
  assert.equal(topic.filter(x=>x.disposition==='technical_review_candidate').length,3);
  const {rows}=await scopedQuery(`SELECT status,projection_status,notes->'rdepPagination' AS pages
    FROM comind_pm.pm_research_sessions WHERE project_id=$1::uuid AND session_key=$2`,
    ['ff0189b5-6733-4ef9-b6ed-e9729c3cd54f',PAGE_SESSION_KEY]);
  assert.equal(rows.length,1);assert.equal(rows[0].status,'complete');assert.equal(rows[0].projection_status,'synced');
  const checkpoint=verifyPaginationCheckpoint(rows[0].pages);
  assert.equal(checkpoint.pages.length,2);
  const offTopic=[];
  for(const p of checkpoint.pages){
    assert.equal(createHash('sha256').update(p.raw).digest('hex'),p.digest);
    offTopic.push(...screenMetadataItemsV2(JSON.parse(p.raw).items));
  }
  assert.equal(offTopic.length,4);
  assert.equal(offTopic.filter(x=>x.disposition==='off_topic_medical').length,4);
  assert.ok([...topic,...offTopic].every(x=>x.automaticIngestionAllowed===false&&x.verifiedScientificClaims===0));
  process.stdout.write(JSON.stringify({receipt:'RDEP-001_RELEVANCE_V2_CONSUMER_ACK',policyVersion:2,
    originalTopicalDigest:receipt.digest,originalPageDigests:checkpoint.pages.map(p=>p.digest),
    technicalReviewCandidates:topic.length,offTopicMedical:offTopic.length,
    automaticIngestionAllowed:false,verifiedScientificClaims:0,providerRequests:0})+'\n');
} finally {await pool.end();}
