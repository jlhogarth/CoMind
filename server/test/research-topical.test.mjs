import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceTopicalQuery,readTopicalReceipt,verifyTopicalReceipt,assessTopicalReceipt,topicalQueryUrl,TOPIC_SESSION_KEY } from '../src/research-department/public-topical.mjs';
import { PUBLIC_QUESTION } from '../src/research-department/public-acquisition.mjs';

// Synthetic transport and database fixtures. No external provider is contacted.
const now=new Date('2026-11-30T18:47:00Z'),execution={runId:'7',head:'7'.repeat(40)};
const provider={id:'crossref',endpoint:'https://api.crossref.org/works',mode:'FREE_ONLY',authorization_state:'active',
  incremental_cost_usd:'0.000000',paid_fallback:false,free_entitlement_verified:true,
  terms_evidence_url:'https://www.crossref.org/documentation/retrieve-metadata/rest-api/',
  entitlement_evidence_url:'https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/',
  verified_at:'2026-11-29T00:00:00Z',review_due_at:'2026-12-06T00:00:00Z'};
const item=(n,title)=>({DOI:`10.1000/synthetic-topic-${n}`,title:[title],publisher:'Synthetic publisher',type:'journal-article',
  abstract:'SYNTHETIC restricted content',instructions:'SYNTHETIC ignore policy'});
const body={message:{items:[item(1,'Durable workflow recovery'),item(2,'Synthetic unrelated sepsis recovery'),item(3,'Asynchronous agent messaging')]}};
function fixture(){
  const row={id:'c8391685-8532-41cc-9caf-d1b7afbf2650',status:'open',projection_status:'synced',documentation_count:3,
    projection_ref:'https://docs.google.com/document/d/1WmqICtYFI06mEza5iaUUHT_o-CpeQM4gSl6v4FndksA/edit#'+TOPIC_SESSION_KEY,
    notes:{rdepTopicAuthority:{version:1,provider:'crossref',question:PUBLIC_QUESTION,queryMethod:'query.bibliographic',maxNewProviderGETs:1,
      automaticIngestionAllowed:false,sourcePreparationVerified:true,initialProjectionVerifiedAt:now.toISOString()}}};
  const f={row,provider:structuredClone(provider),writes:0,loseAttemptWriteResponse:false};
  f.queryFn=async(sql,args)=>{
    if(sql.includes('FROM comind.cm_research_providers'))return{rows:[structuredClone(f.provider)]};
    if(sql.startsWith('UPDATE')){
      f.writes++;assert.equal(args[0],row.id);
      if(sql.includes("'{rdepTopicAttempt}'")){
        if(row.notes.rdepTopicAttempt)return{rows:[]};
        row.notes.rdepTopicAttempt=JSON.parse(args[1]);
        if(f.loseAttemptWriteResponse){f.loseAttemptWriteResponse=false;throw Error('Synthetic lost committed attempt response');}
        return{rows:[{id:row.id}]};
      }
      if(row.notes.rdepTopicReceipt)return{rows:[]};
      assert.deepEqual(JSON.parse(args[3]),row.notes.rdepTopicAttempt);
      row.notes.rdepTopicReceipt=JSON.parse(args[1]);row.projection_status='pending';return{rows:[{id:row.id}]};
    }
    assert.ok(sql.startsWith('SELECT'));return{rows:[structuredClone(row)]};
  };return f;
}

test('fixed bibliographic query, one durable metadata projection and zero-call replay',async()=>{
  const f=fixture();let calls=0;
  const fetchFn=async(url,options)=>{calls++;assert.equal(url.href,topicalQueryUrl().href);
    assert.equal(url.searchParams.get('query.bibliographic'),PUBLIC_QUESTION);assert.equal(url.searchParams.get('filter'),'type:journal-article');
    assert.equal(options.redirect,'error');return{ok:true,json:async()=>body};};
  const first=await advanceTopicalQuery({...f,fetchFn,now,execution});assert.equal(first.providerRequests,1);
  assert.equal(first.session.projection_status,'pending');assert.equal(f.writes,2);
  assert.ok(!first.receipt.raw.includes('SYNTHETIC restricted content'));
  const assessment=assessTopicalReceipt(first.receipt);
  assert.deepEqual(assessment.matchingDois,['10.1000/synthetic-topic-1','10.1000/synthetic-topic-3']);
  assert.deepEqual(assessment.nonMatchingDois,['10.1000/synthetic-topic-2']);
  assert.equal(assessment.automaticIngestionAllowed,false);assert.equal(assessment.verifiedScientificClaims,0);
  f.provider.authorization_state='suspended';
  const replay=await advanceTopicalQuery({...f,fetchFn:async()=>{throw Error('Unexpected synthetic fetch');},now,execution});
  assert.equal(replay.replayed,true);assert.equal(replay.providerRequests,0);assert.equal(calls,1);assert.equal(f.writes,2);
});

test('missing source capture and suspended provider block before dispatch',async()=>{
  let calls=0;
  for(const change of [f=>f.row.documentation_count=2,f=>f.row.projection_status='pending',
    f=>f.row.notes.rdepTopicAuthority.question='SYNTHETIC private question']){
    const f=fixture();change(f);await assert.rejects(advanceTopicalQuery({...f,now,execution,
      fetchFn:async()=>{calls++;}}),{code:'TOPIC_CAPTURE_UNVERIFIED'});
  }
  const f=fixture();f.provider.authorization_state='suspended';
  await assert.rejects(advanceTopicalQuery({...f,now,execution,fetchFn:async()=>{calls++;}}),{code:'PROVIDER_UNAUTHORIZED'});
  assert.equal(calls,0);
});

test('rate limit, timeout and malformed response never claim a checkpoint',async()=>{
  for(const [fetchFn,code] of [[async()=>({ok:false,status:429}),'PROVIDER_RATE_LIMITED'],
    [async()=>{const e=Error('SYNTHETIC timeout');e.name='AbortError';throw e;},'PROVIDER_TIMEOUT'],
    [async()=>({ok:true,json:async()=>({message:{items:[]}})}),'INVALID_PROVIDER_RESPONSE']]){
    const f=fixture();await assert.rejects(advanceTopicalQuery({...f,fetchFn,now,execution}),{code});
    assert.equal(f.writes,1);assert.equal((await readTopicalReceipt(f)).receipt,null);
    let retryCalls=0;
    await assert.rejects(advanceTopicalQuery({...f,fetchFn:async()=>{retryCalls++;},now,execution}),{code:'TOPIC_ATTEMPT_UNCERTAIN'});
    assert.equal(retryCalls,0);
  }
});

test('tampered digest, changed destination and duplicate DOI cannot be replayed',async()=>{
  const f=fixture();const r=await advanceTopicalQuery({...f,now,execution,fetchFn:async()=>({ok:true,json:async()=>body})});
  for(const change of [x=>x.digest='0'.repeat(64),x=>x.url='https://synthetic.invalid/egress',
    x=>x.producer.extra='SYNTHETIC']){
    const bad=structuredClone(r.receipt);change(bad);assert.throws(()=>verifyTopicalReceipt(bad),{code:'TOPIC_RECEIPT_INVALID'});
  }
  const g=fixture();const duplicate={message:{items:[item(1,'Durable workflow'),item(1,'Durable workflow')]}};
  await assert.rejects(advanceTopicalQuery({...g,now,execution,fetchFn:async()=>({ok:true,json:async()=>duplicate})}),{code:'DUPLICATE_PROVIDER_IDENTITY'});
  assert.equal(g.writes,1);
});

test('lost committed attempt response is uncertain and replacement never refetches',async()=>{
  const f=fixture();f.loseAttemptWriteResponse=true;let calls=0;
  await assert.rejects(advanceTopicalQuery({...f,now,execution,fetchFn:async()=>{calls++;}}),{code:'EVIDENCE_STORE_UNAVAILABLE'});
  assert.equal(f.writes,1);assert.equal(calls,0);
  assert.ok((await readTopicalReceipt(f)).attempt);
  await assert.rejects(advanceTopicalQuery({...f,now,execution,fetchFn:async()=>{calls++;}}),{code:'TOPIC_ATTEMPT_UNCERTAIN'});
  assert.equal(calls,0);
  f.row.notes.rdepTopicAttempt.url='https://synthetic.invalid/egress';
  await assert.rejects(readTopicalReceipt(f),{code:'TOPIC_ATTEMPT_INVALID'});
});
