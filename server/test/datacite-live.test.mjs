import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceDataCiteQuery,readDataCiteReceipt,verifyDataCiteReceipt,DATACITE_SESSION_KEY } from '../src/research-department/datacite-live.mjs';
import { DATACITE_QUESTION } from '../src/research-department/datacite-adapter.mjs';
import { dataCitePageUrl } from '../src/research-department/datacite-adapter.mjs';

const now=new Date('2026-12-01T05:45:00Z'),execution={runId:'71',head:'7'.repeat(40)};
const provider={id:'datacite',endpoint:'https://api.datacite.org/dois',mode:'FREE_ONLY',authorization_state:'active',
  incremental_cost_usd:'0.000000',paid_fallback:false,free_entitlement_verified:true,
  terms_evidence_url:'https://support.datacite.org/docs/datacite-data-file-use-policy',
  entitlement_evidence_url:'https://datacite.org/fees/',
  verified_at:'2026-11-30T00:00:00Z',review_due_at:'2026-12-07T00:00:00Z'};
const item={id:'10.1000/synthetic-datacite',type:'dois',attributes:{doi:'10.1000/synthetic-datacite',
  titles:[{title:'Durable workflow recovery'}],publisher:'Synthetic publisher',
  types:{resourceTypeGeneral:'Software'},state:'findable',abstract:'Synthetic untrusted private text'}};
const body={data:[item],links:{next:null}};
function fixture(){
  const row={id:'aa7a8c04-f168-429b-96ed-16691cbddc7b',status:'open',projection_status:'synced',documentation_count:4,
    projection_ref:'https://docs.google.com/document/d/1WmqICtYFI06mEza5iaUUHT_o-CpeQM4gSl6v4FndksA/edit#'+DATACITE_SESSION_KEY,
    notes:{officialDocsCaptured:{sourceRunBookReadback:true},rdepDataCiteAuthority:{version:1,provider:'datacite',
      question:DATACITE_QUESTION,maxNewProviderGETs:1,automaticIngestionAllowed:false,sourcePreparationVerified:true}}};
  const f={row,provider:structuredClone(provider),writes:0};
  f.queryFn=async(sql,args)=>{
    if(sql.includes('FROM comind.cm_research_providers'))return{rows:f.provider?[structuredClone(f.provider)]:[]};
    if(sql.startsWith('UPDATE')){
      f.writes++;assert.equal(args[0],row.id);
      if(sql.includes("'{rdepDataCiteAttempt}'")){
        if(row.notes.rdepDataCiteAttempt)return{rows:[]};
        row.notes.rdepDataCiteAttempt=JSON.parse(args[1]);return{rows:[{id:row.id}]};
      }
      if(row.notes.rdepDataCiteReceipt)return{rows:[]};
      assert.deepEqual(JSON.parse(args[3]),row.notes.rdepDataCiteAttempt);
      row.notes.rdepDataCiteReceipt=JSON.parse(args[1]);row.projection_status='pending';return{rows:[{id:row.id}]};
    }
    assert.ok(sql.startsWith('SELECT'));return{rows:[structuredClone(row)]};
  };return f;
}

test('bounded DataCite metadata projection, durable receipt and zero-call replay',async()=>{
  const f=fixture();let calls=0;
  const fetchFn=async(url,options)=>{calls++;assert.equal(url.href,dataCitePageUrl('1').href);
    assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
    return {ok:true,json:async()=>body};};
  const first=await advanceDataCiteQuery({...f,fetchFn,now,execution});
  assert.equal(first.providerRequests,1);assert.equal(f.writes,2);assert.equal(calls,1);
  assert.equal(JSON.parse(first.receipt.raw).records[0].document_identifier,item.id);
  assert.ok(!first.receipt.raw.includes('Synthetic untrusted private text'));
  assert.equal(first.receipt.automaticIngestionAllowed,false);
  f.provider.authorization_state='suspended';
  const replay=await advanceDataCiteQuery({...f,fetchFn:async()=>{throw Error('Unexpected fetch');},now,execution});
  assert.equal(replay.providerRequests,0);assert.equal(replay.replayed,true);
});

test('disabled provider and missing source capture deny before dispatch',async()=>{
  for(const change of [f=>f.provider.mode='DISABLED',f=>f.provider.authorization_state='suspended',
    f=>f.provider.incremental_cost_usd='0.01',f=>f.row.documentation_count=3]){
    const f=fixture();change(f);let calls=0;
    await assert.rejects(advanceDataCiteQuery({...f,now,execution,fetchFn:async()=>{calls++;}}));
    assert.equal(calls,0);assert.equal(f.writes,0);
  }
});

test('timeout or invalid response preserves uncertain attempt without blind retry',async()=>{
  for(const [fetchFn,code] of [[async()=>{const e=Error('synthetic timeout');e.name='AbortError';throw e;},'PROVIDER_TIMEOUT'],
    [async()=>({ok:true,json:async()=>({data:[{...item,attributes:{...item.attributes,state:'draft'}}],links:{next:null}})}),'INVALID_PROVIDER_METADATA']]){
    const f=fixture();await assert.rejects(advanceDataCiteQuery({...f,fetchFn,now,execution}),{code});
    assert.equal(f.writes,1);assert.equal((await readDataCiteReceipt(f)).receipt,null);
    let calls=0;await assert.rejects(advanceDataCiteQuery({...f,fetchFn:async()=>{calls++;},now,execution}),{code:'DATACITE_ATTEMPT_UNCERTAIN'});
    assert.equal(calls,0);
  }
});
