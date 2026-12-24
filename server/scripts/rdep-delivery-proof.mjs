import assert from 'node:assert/strict';
import {openRdepHostedTestContext} from './rdep-hosted-context.mjs';
import {prepareDelivery,readDelivery} from '../src/research-department/delivery-ack.mjs';

const phase=process.argv[2];
if(!['interrupt','resume'].includes(phase))throw Error('RDEP_PHASE_DENIED');
const {pool,scopedQuery}=openRdepHostedTestContext();
try{
  const result=phase==='interrupt'?await prepareDelivery({queryFn:scopedQuery}):await readDelivery({queryFn:scopedQuery});
  assert.ok(result.delivery);
  if(phase==='resume')assert.ok(['PREPARED','ACKNOWLEDGED'].includes(result.delivery.state));
  process.stdout.write(JSON.stringify({proof:phase==='interrupt'?'RDEP-001_DELIVERY_PREPARED_INTERRUPTION':'RDEP-001_DELIVERY_PRE_ACK_RESUME',
    intentDigest:result.delivery.intentDigest,state:result.delivery.state,sourceDigest:result.delivery.sourceDigest,
    replayed:result.replayed??true,providerRequests:0,expectedExit:phase==='interrupt'?75:0})+'\n');
  if(phase==='interrupt')process.exitCode=75;
}finally{await pool.end();}
