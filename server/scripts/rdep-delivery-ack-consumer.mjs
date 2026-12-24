import assert from 'node:assert/strict';
import {openRdepHostedTestContext} from './rdep-hosted-context.mjs';
import {readDelivery,acknowledgeDelivery} from '../src/research-department/delivery-ack.mjs';

const {pool,scopedQuery,event}=openRdepHostedTestContext();
try{
  const before=await readDelivery({queryFn:scopedQuery});
  assert.ok(before.delivery);
  let result=before;
  let replayed=true;
  if(before.delivery.state==='PREPARED'){
    const d=before.delivery;
    result=await acknowledgeDelivery({queryFn:scopedQuery,ack:{intentDigest:d.intentDigest,refId:d.refId,
      linkId:d.linkId,sourceDigest:d.sourceDigest,consumerHead:event.pull_request.head.sha,
      consumerRunId:process.env.GITHUB_RUN_ID}});
    replayed=false;
  }
  assert.equal(result.delivery.state,'ACKNOWLEDGED');
  process.stdout.write(JSON.stringify({receipt:'RDEP-001_DOWNSTREAM_DELIVERY_ACK',
    intentDigest:result.delivery.intentDigest,sourceDigest:result.delivery.sourceDigest,
    consumer:result.delivery.ack,state:result.delivery.state,replayed,providerRequests:0})+'\n');
}finally{await pool.end();}
