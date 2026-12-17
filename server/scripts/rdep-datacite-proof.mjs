import assert from 'node:assert/strict';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { advanceDataCiteQuery,readDataCiteReceipt,DATACITE_SESSION_KEY } from '../src/research-department/datacite-live.mjs';

const phase=process.argv[2];
if(!['interrupt','resume'].includes(phase))throw new Error('RDEP_PHASE_DENIED');
const {pool,scopedQuery,event}=openRdepHostedTestContext();
try {
  if(phase==='resume')assert.ok((await readDataCiteReceipt({queryFn:scopedQuery})).receipt);
  const result=await advanceDataCiteQuery({queryFn:scopedQuery,fetchFn:fetch,now:new Date(),
    execution:{runId:process.env.GITHUB_RUN_ID,head:event.pull_request.head.sha}});
  const records=JSON.parse(result.receipt.raw).records;
  if(phase==='interrupt'){
    process.stdout.write(JSON.stringify({proof:'RDEP-001_DATACITE_INTERRUPTION',sessionKey:DATACITE_SESSION_KEY,
      mode:result.replayed?'prior_receipt_replayed':'new_metadata_receipt',digest:result.receipt.digest,
      producer:result.receipt.producer,providerRequests:result.providerRequests,records:records.length,
      expectedExit:75,automaticIngestionAllowed:false})+'\n');
    process.exitCode=75;
  }else{
    assert.equal(result.replayed,true);assert.equal(result.providerRequests,0);
    process.stdout.write(JSON.stringify({proof:'RDEP-001_DATACITE_RESUME',sessionKey:DATACITE_SESSION_KEY,
      originalProducer:result.receipt.producer,digest:result.receipt.digest,records:records.length,
      providerRequests:0,status:result.session.status,projectionStatus:result.session.projection_status,
      automaticIngestionAllowed:false,verifiedScientificClaims:0})+'\n');
  }
}finally{await pool.end();}
