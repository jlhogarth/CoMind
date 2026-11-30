import assert from 'node:assert/strict';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { advanceTopicalQuery,readTopicalReceipt,assessTopicalReceipt,TOPIC_SESSION_KEY } from '../src/research-department/public-topical.mjs';

const phase=process.argv[2];
if(!['interrupt','resume'].includes(phase))throw new Error('RDEP_PHASE_DENIED');
const {pool,scopedQuery,event}=openRdepHostedTestContext();
try {
  if(phase==='resume'){
    const prior=await readTopicalReceipt({queryFn:scopedQuery});
    assert.ok(prior.receipt,'No durable first-query receipt to resume');
  }
  const result=await advanceTopicalQuery({queryFn:scopedQuery,fetchFn:fetch,now:new Date(),
    execution:{runId:process.env.GITHUB_RUN_ID,head:event.pull_request.head.sha}});
  const assessed=assessTopicalReceipt(result.receipt);
  if(phase==='interrupt'){
    process.stdout.write(JSON.stringify({proof:'RDEP-001_TOPIC_INTERRUPTION',sessionKey:TOPIC_SESSION_KEY,
      mode:result.replayed?'prior_receipt_replayed':'new_metadata_receipt',digest:result.receipt.digest,
      producer:result.receipt.producer,providerRequests:result.providerRequests,expectedExit:75,
      sourceIngestionAccepted:false})+'\n');
    process.exitCode=75;
  }else{
    assert.equal(result.replayed,true);assert.equal(result.providerRequests,0);
    process.stdout.write(JSON.stringify({proof:'RDEP-001_TOPIC_RESUME',sessionKey:TOPIC_SESSION_KEY,
      originalProducer:result.receipt.producer,digest:result.receipt.digest,
      records:JSON.parse(result.receipt.raw).message.items.length,matchingTitleCues:assessed.matchingDois.length,
      nonMatchingTitles:assessed.nonMatchingDois.length,providerRequests:0,
      status:result.session.status,projectionStatus:result.session.projection_status,
      automaticIngestionAllowed:false,verifiedScientificClaims:0})+'\n');
  }
} finally {await pool.end();}
