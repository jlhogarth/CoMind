import assert from 'node:assert/strict';
import {openRdepHostedTestContext} from './rdep-hosted-context.mjs';
import {readDelivery} from '../src/research-department/delivery-ack.mjs';

const {pool,scopedQuery}=openRdepHostedTestContext({readOnly:true});
try{
  const {delivery}=await readDelivery({queryFn:scopedQuery});
  assert.ok(delivery);
  assert.equal(delivery.state,'ACKNOWLEDGED');
  assert.ok(delivery.ack);
  assert.equal(delivery.ack.intentDigest,delivery.intentDigest);
  process.stdout.write(JSON.stringify({receipt:'RDEP-001_DOWNSTREAM_ACK_RECONCILED',
    intentDigest:delivery.intentDigest,sourceDigest:delivery.sourceDigest,
    acceptedConsumer:delivery.ack,providerRequests:0,ackPresent:true})+'\n');
}finally{await pool.end();}
