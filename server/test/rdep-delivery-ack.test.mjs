import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareDelivery,acknowledgeDelivery,readDelivery} from '../src/research-department/delivery-ack.mjs';

const REF='3c92ef54-7840-4a10-ab98-9ebb5ea38a54';
const LINK='da34c8c3-2cf1-465b-82eb-8a62b8393ad8';
const DIGEST='3a633ac2c9eec99048d13d5132c1b8026abf6264e5b2c51e19220b785baa22ba';
function fixture(){
  const row={id:'de608474-f2a1-4444-af97-d4b5314be999',status:'complete',projection_status:'synced',
    notes:{rdepDataCiteReceipt:{digest:DIGEST}},ref_id:REF,document_identifier:'10.25968/opus-864',
    external_id:'10.25968/opus-864',link_id:LINK,authority_level:'unverified',lifecycle_status:'candidate',
    ref_metadata:{source_digest:DIGEST,automatic_ingestion_allowed:false},
    link_metadata:{source_digest:DIGEST,automatic_ingestion_allowed:false}};
  let writes=0,lose=false;
  const queryFn=async(sql,args)=>{
    if(sql.startsWith('SELECT'))return{rows:[structuredClone(row)]};
    if(sql.startsWith('UPDATE')){
      writes++;
      const next=JSON.parse(args[1]);
      if(sql.includes("notes->'rdepDelivery' IS NULL")){
        if(row.notes.rdepDelivery)return{rows:[]};
      }else if(JSON.stringify(row.notes.rdepDelivery)!==JSON.stringify(JSON.parse(args[3])))return{rows:[]};
      row.notes.rdepDelivery=next;
      if(lose){lose=false;throw Error('lost committed write response');}
      return{rows:[{id:row.id}]};
    }
    throw Error('unexpected SQL');
  };
  return{row,queryFn,get writes(){return writes;},loseNext(){lose=true;}};
}
const ack=d=>({intentDigest:d.intentDigest,refId:REF,linkId:LINK,sourceDigest:DIGEST,
  consumerHead:'a'.repeat(40),consumerRunId:'12345'});

test('prepared delivery survives missing ACK, independent ACK and idempotent readback',async()=>{
  const f=fixture();const prepared=await prepareDelivery(f);
  assert.equal(prepared.delivery.state,'PREPARED');assert.equal(f.writes,1);
  assert.equal((await readDelivery(f)).delivery.ack,undefined);
  const accepted=await acknowledgeDelivery({...f,ack:ack(prepared.delivery)});
  assert.equal(accepted.delivery.state,'ACKNOWLEDGED');assert.equal(f.writes,2);
  const replay=await acknowledgeDelivery({...f,ack:ack(prepared.delivery)});
  assert.equal(replay.replayed,true);assert.equal(f.writes,2);
});

test('wrong source, link, digest and consumer identity cannot acknowledge',async()=>{
  const f=fixture();const d=(await prepareDelivery(f)).delivery;
  for(const change of [a=>a.refId='00000000-0000-4000-8000-000000000000',a=>a.linkId='00000000-0000-4000-8000-000000000000',
    a=>a.sourceDigest='0'.repeat(64),a=>a.consumerHead='bad']){
    const a=ack(d);change(a);await assert.rejects(acknowledgeDelivery({...f,ack:a}),{code:'DELIVERY_ACK_INVALID'});
  }
  assert.equal(f.writes,1);assert.equal((await readDelivery(f)).delivery.state,'PREPARED');
});

test('lost committed response is resolved by readback without duplicate intent or ACK',async()=>{
  const f=fixture();f.loseNext();await assert.rejects(prepareDelivery(f),{code:'EVIDENCE_STORE_UNAVAILABLE'});
  assert.equal((await readDelivery(f)).delivery.state,'PREPARED');
  assert.equal((await prepareDelivery(f)).replayed,true);
  const a=ack((await readDelivery(f)).delivery);f.loseNext();
  await assert.rejects(acknowledgeDelivery({...f,ack:a}),{code:'EVIDENCE_STORE_UNAVAILABLE'});
  assert.equal((await readDelivery(f)).delivery.state,'ACKNOWLEDGED');
  assert.equal((await acknowledgeDelivery({...f,ack:a})).replayed,true);
  assert.equal(f.writes,2);
});

test('foreign or mismatched source cannot prepare a delivery',async()=>{
  const f=fixture();f.row.ref_metadata.source_digest='0'.repeat(64);
  await assert.rejects(prepareDelivery(f),{code:'DELIVERY_SOURCE_MISMATCH'});
  assert.equal(f.writes,0);
});
