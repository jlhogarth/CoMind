import assert from 'node:assert/strict';
import {openRdepHostedTestContext} from './rdep-hosted-context.mjs';
import {readDelivery,acknowledgeDelivery} from '../src/research-department/delivery-ack.mjs';

const {pool,scopedQuery}=openRdepHostedTestContext();
try{
  const before=await readDelivery({queryFn:scopedQuery});
  assert.equal(before.delivery?.state,'ACKNOWLEDGED');
  const accepted=before.delivery.ack;
  const attempts=[
    [a=>{a.refId='00000000-0000-4000-8000-000000000000';},'DELIVERY_ACK_INVALID'],
    [a=>{a.linkId='00000000-0000-4000-8000-000000000000';},'DELIVERY_ACK_INVALID'],
    [a=>{a.sourceDigest='0'.repeat(64);},'DELIVERY_ACK_INVALID'],
    [a=>{a.intentDigest='0'.repeat(64);},'DELIVERY_ACK_INVALID'],
    [a=>{a.consumerHead='0'.repeat(40);},'DELIVERY_ACK_CONFLICT'],
  ];
  for(const [change,code] of attempts){
    const wrong=structuredClone(accepted);change(wrong);
    await assert.rejects(acknowledgeDelivery({queryFn:scopedQuery,ack:wrong}),{code});
    assert.deepEqual((await readDelivery({queryFn:scopedQuery})).delivery,before.delivery);
  }
  process.stdout.write(JSON.stringify({proof:'RDEP-001_LIVE_WRONG_ACK_REJECTED',rejected:attempts.length,
    acceptedIntentDigest:before.delivery.intentDigest,state:before.delivery.state,
    acceptedConsumerRunId:accepted.consumerRunId,providerRequests:0,acceptedReceiptUnchanged:true})+'\n');
}finally{await pool.end();}
