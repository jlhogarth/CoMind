import test from 'node:test';
import assert from 'node:assert/strict';
import { advancePublicPagination,readPublicPagination,verifyPaginationCheckpoint,assessPaginationRelevance,publicPageUrl,PAGE_SESSION_KEY } from '../src/research-department/public-pagination.mjs';
import { PUBLIC_QUESTION } from '../src/research-department/public-acquisition.mjs';

// All identities, dates and provider content in this file are synthetic fixtures.
const now=new Date('2026-11-30T10:00:00Z');
const execution={runId:'1',head:'1'.repeat(40)};
const provider={id:'crossref',endpoint:'https://api.crossref.org/works',mode:'FREE_ONLY',authorization_state:'active',incremental_cost_usd:'0.000000',paid_fallback:false,free_entitlement_verified:true,
  terms_evidence_url:'https://www.crossref.org/documentation/retrieve-metadata/rest-api/',entitlement_evidence_url:'https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/',verified_at:'2026-11-29T00:00:00Z',review_due_at:'2026-12-06T00:00:00Z'};
const work=n=>({DOI:`10.1000/synthetic-page-${n}`,title:[`Synthetic page title${n}`],publisher:'Synthetic publisher',type:'journal-article'});
const response=(start,next='SYNTHETIC_CURSOR')=>({ok:true,json:async()=>({message:{items:[work(start),work(start+1)],'next-cursor':next},private:'SYNTHETIC do not retain'})});
function fixture() {
  const row={id:'aac33b19-ef30-4c56-9b40-d5088524be06',status:'open',projection_status:'synced',documentation_captured:true,
    projection_ref:'https://docs.google.com/document/d/1WmqICtYFI06mEza5iaUUHT_o-CpeQM4gSl6v4FndksA/edit#'+PAGE_SESSION_KEY,
    notes:{rdepPageAuthority:{version:1,provider:'crossref',question:PUBLIC_QUESTION,maxPages:2,pageSize:2,filter:'type:journal-article',mode:'metadata_discovery_only',initialProjectionVerifiedAt:now.toISOString()}}};
  const f={row,provider:structuredClone(provider),calls:[],writes:0,loseWrite:false,race:false};
  f.queryFn=async(sql,args)=>{
    f.calls.push(sql);
    if(sql.includes('FROM comind.cm_research_providers'))return{rows:[structuredClone(f.provider)]};
    if(sql.startsWith('UPDATE')){
      f.writes++;if(f.race)return{rows:[]};
      assert.equal(args[0],row.id);assert.deepEqual(args[3]==null?null:JSON.parse(args[3]),row.notes.rdepPagination??null);
      // JSONB key order may differ from the producer's object insertion order.
      row.notes.rdepPagination=Object.fromEntries(Object.entries(JSON.parse(args[1])).reverse());row.projection_status='pending';
      if(f.loseWrite){f.loseWrite=false;throw new Error('Synthetic lost write response after commit');}
      return{rows:[{id:row.id}]};
    }
    assert.ok(sql.startsWith('SELECT'));return{rows:[structuredClone(row)]};
  };return f;
}

test('two pages checkpoint cursor, metadata-only content and read-only completed replay',async()=>{
  const f=fixture();let requests=0;
  const fetchFn=async u=>{requests++;assert.equal(u.origin+u.pathname,'https://api.crossref.org/works');
    assert.equal(u.searchParams.get('query'),PUBLIC_QUESTION);assert.equal(u.searchParams.get('rows'),'2');
    assert.equal(u.searchParams.get('filter'),'type:journal-article');
    assert.equal(u.searchParams.get('cursor'),requests===1?'*':'SYNTHETIC_CURSOR');return response(requests===1?1:3);};
  const first=await advancePublicPagination({...f,fetchFn,now,execution});assert.equal(first.checkpoint.pages.length,1);assert.equal(first.session.projection_status,'pending');
  assert.ok(!first.checkpoint.pages[0].raw.includes('do not retain'));
  const second=await advancePublicPagination({...f,fetchFn,now,execution});assert.equal(second.checkpoint.complete,true);assert.equal(second.checkpoint.pages.length,2);
  const writes=f.writes;f.provider.authorization_state='revoked';
  const replay=await advancePublicPagination({...f,fetchFn:async()=>{throw new Error('Synthetic unexpected request');},now,execution});
  assert.equal(replay.replayed,true);assert.equal(replay.providerRequests,0);assert.equal(f.writes,writes);assert.equal(requests,2);
});

test('missing capture, changed authority and invalid execution block before network',async()=>{
  let sends=0;
  for(const change of [f=>f.row.documentation_captured=false,f=>f.row.projection_status='pending',f=>f.row.notes.rdepPageAuthority.maxPages=3,f=>f.row.projection_ref='https://synthetic.invalid/source']) {
    const f=fixture();change(f);await assert.rejects(advancePublicPagination({...f,now,execution,fetchFn:async()=>{sends++;}}),{code:'PAGE_CAPTURE_UNVERIFIED'});assert.equal(f.writes,0);
  }
  const f=fixture();await assert.rejects(advancePublicPagination({...f,now,execution:{},fetchFn:async()=>{sends++;}}),{code:'PAGE_EXECUTION_UNVERIFIED'});assert.equal(sends,0);
});

test('replacement revalidates current provider after interruption and preserves prior page on denial',async()=>{
  const f=fixture();await advancePublicPagination({...f,now,execution,fetchFn:async()=>response(1)});const before=structuredClone(f.row.notes.rdepPagination);
  f.provider.authorization_state='suspended';let sends=0;
  await assert.rejects(advancePublicPagination({...f,now,execution,fetchFn:async()=>{sends++;}}),{code:'PROVIDER_UNAUTHORIZED'});
  assert.deepEqual(f.row.notes.rdepPagination,before);assert.equal(sends,0);
});

test('stale cursor and tampered checkpoint cannot cause blind restart or a provider call',async()=>{
  const f=fixture();await advancePublicPagination({...f,now,execution,fetchFn:async()=>response(1)});let sends=0;
  await assert.rejects(advancePublicPagination({...f,now:new Date(now.getTime()+300000),execution,fetchFn:async()=>{sends++;}}),{code:'PAGE_CURSOR_STALE'});
  f.row.notes.rdepPagination.pages[0].raw+=' ';
  await assert.rejects(readPublicPagination(f),{code:'PAGE_CHECKPOINT_CHECKSUM_MISMATCH'});assert.equal(sends,0);
});

test('lost committed write response recovers through readback before the next page, without refetching page one',async()=>{
  const f=fixture();f.loseWrite=true;let requests=0;
  const fetchFn=async u=>{requests++;return response(u.searchParams.get('cursor')==='*'?1:3);};
  await assert.rejects(advancePublicPagination({...f,now,execution,fetchFn}),{code:'EVIDENCE_STORE_UNAVAILABLE'});
  assert.equal((await readPublicPagination(f)).checkpoint.pages.length,1);
  const resumed=await advancePublicPagination({...f,now,execution,fetchFn});assert.equal(resumed.checkpoint.complete,true);assert.equal(requests,2);
});

test('provider rate limit, missing cursor and repeated page do not advance the accepted checkpoint',async()=>{
  const f=fixture();await advancePublicPagination({...f,now,execution,fetchFn:async()=>response(1)});const before=structuredClone(f.row.notes.rdepPagination);
  for(const [fetchFn,code]of [[async()=>({ok:false,status:429}),'PROVIDER_RATE_LIMITED'],
    [async()=>response(3,null),'PROVIDER_CURSOR_UNVERIFIED'],[async()=>response(1),'PAGINATION_NO_PROGRESS']]){
    await assert.rejects(advancePublicPagination({...f,now,execution,fetchFn}),{code});assert.deepEqual(f.row.notes.rdepPagination,before);
  }
});

test('short or empty terminal page ends discovery without a further request',async()=>{
  for(const items of [[],[work(1)]]){
    const f=fixture();const r=await advancePublicPagination({...f,now,execution,fetchFn:async()=>({ok:true,json:async()=>({message:{items}})})});
    assert.equal(r.checkpoint.complete,true);assert.equal(JSON.parse(r.checkpoint.pages[0].raw).nextCursor,null);
  }
});

test('cursor is opaque query data on an immutable endpoint and empty or excessive cursors fail closed',()=>{
  const u=publicPageUrl('https://synthetic.invalid/?secret=synthetic#fragment');assert.equal(u.origin,'https://api.crossref.org');
  assert.equal(u.searchParams.get('cursor'),'https://synthetic.invalid/?secret=synthetic#fragment');
  for(const bad of ['',null,'x'.repeat(32769),'SYNTHETIC\nCURSOR'])assert.throws(()=>publicPageUrl(bad),{code:'PROVIDER_CURSOR_UNVERIFIED'});
  assert.throws(()=>verifyPaginationCheckpoint({version:2}),{code:'PAGE_CHECKPOINT_INVALID'});
});

test('checkpoint compare-and-swap rejects a stale writer without reporting accepted pagination',async()=>{
  const f=fixture();f.race=true;
  await assert.rejects(advancePublicPagination({...f,now,execution,fetchFn:async()=>response(1)}),{code:'PAGE_CHECKPOINT_RACE'});
  assert.equal(f.row.notes.rdepPagination,undefined);
});

test('real observed off-topic title pattern cannot become useful research or automatic ingestion acceptance',async()=>{
  const f=fixture();
  const items=[{...work(1),title:['Interleukin 10 as an anti-inflammatory agent in sepsis']},
    {...work(2),title:['Peripheral vascular recovery time after shock']}];
  const r=await advancePublicPagination({...f,now,execution,fetchFn:async()=>({ok:true,json:async()=>({message:{items,'next-cursor':'SYNTHETIC_CURSOR'}})})});
  const assessed=assessPaginationRelevance(r.checkpoint);
  assert.equal(assessed.matchingDois.length,0);assert.equal(assessed.nonMatchingDois.length,2);
  assert.equal(assessed.disposition,'no_title_cues_do_not_ingest');assert.equal(assessed.automaticIngestionAllowed,false);
  assert.equal(assessed.verifiedScientificClaims,0);assert.deepEqual(assessed.checkpointDigests,r.checkpoint.pages.map(p=>p.digest));
});

test('technical title cues nominate review candidates without asserting scientific quality or ingestion authority',async()=>{
  const f=fixture();const items=[{...work(1),title:['Durable workflows and asynchronous messaging']},
    {...work(2),title:['A clinical recovery agent']}];
  const r=await advancePublicPagination({...f,now,execution,fetchFn:async()=>({ok:true,json:async()=>({message:{items,'next-cursor':'SYNTHETIC_CURSOR'}})})});
  const assessed=assessPaginationRelevance(r.checkpoint);
  assert.deepEqual(assessed.matchingDois,[work(1).DOI]);assert.deepEqual(assessed.nonMatchingDois,[work(2).DOI]);
  assert.equal(assessed.disposition,'title_cues_require_further_review');assert.equal(assessed.automaticIngestionAllowed,false);
});
