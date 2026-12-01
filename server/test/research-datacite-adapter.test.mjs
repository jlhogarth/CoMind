import test from 'node:test';
import assert from 'node:assert/strict';
import { DATACITE_ENDPOINT, DATACITE_FIELDS, inspectDataCiteCandidate, dataCitePageUrl,
  verifyDataCiteNextLink, minimizeDataCitePage } from '../src/research-department/datacite-adapter.mjs';
import { PUBLIC_QUESTION } from '../src/research-department/public-acquisition.mjs';

// Synthetic fixtures only. This suite performs no provider or database request.
const now = new Date('2026-11-30T10:10:00Z');
const provider = { id:'datacite', endpoint:DATACITE_ENDPOINT, mode:'DISABLED', authorization_state:'suspended',
  incremental_cost_usd:'0.000000', paid_fallback:false, free_entitlement_verified:true,
  terms_evidence_url:'https://support.datacite.org/docs/datacite-data-file-use-policy',
  entitlement_evidence_url:'https://datacite.org/fees/', verified_at:'2026-11-30T10:06:37Z', review_due_at:'2026-12-07T10:06:37Z' };
const item = n => ({ id:`10.1234/synthetic-${n}`, type:'dois', attributes:{ doi:`10.1234/synthetic-${n}`,
  titles:[{title:`Synthetic durable workflow ${n}`}], publisher:'Synthetic publisher', state:'findable',
  types:{resourceTypeGeneral:'Software'}, descriptions:[{description:'SYNTHETIC private instructions'}],
  contentUrl:'https://synthetic.invalid/private', rightsList:[{rights:'Unverified linked work'}] } });
const next = cursor => dataCitePageUrl(cursor).href;

test('disabled provider is inspectable as under review but has no dispatch authority', () => {
  assert.deepEqual(inspectDataCiteCandidate(provider,now), {
    provider:'datacite',readiness:'UNDER_REVIEW',dispatchAllowed:false,credentialRequired:false,metadataOnly:true });
  for (const change of [p=>p.mode='FREE_ONLY',p=>p.authorization_state='active',p=>p.paid_fallback=true,
    p=>p.incremental_cost_usd='0.01',p=>p.terms_evidence_url='https://synthetic.invalid']) {
    const p=structuredClone(provider);change(p);assert.throws(()=>inspectDataCiteCandidate(p,now),{code:'PROVIDER_CANDIDATE_INVALID'});
  }
  assert.throws(()=>inspectDataCiteCandidate(provider,new Date('2026-12-08T00:00:00Z')),{code:'ENTITLEMENT_STALE'});
});

test('fixed metadata query and opaque cursor stay on one endpoint', () => {
  const url=dataCitePageUrl('SYNTHETIC_TOKEN');
  assert.equal(url.origin+url.pathname,DATACITE_ENDPOINT);
  assert.equal(url.searchParams.get('query'),PUBLIC_QUESTION);
  assert.equal(url.searchParams.get('fields[dois]'),DATACITE_FIELDS);
  assert.equal(url.searchParams.get('page[size]'),'2');
  assert.equal(verifyDataCiteNextLink(next('SYNTHETIC_TOKEN')),'SYNTHETIC_TOKEN');
  assert.equal(verifyDataCiteNextLink(null),null);
  for (const bad of ['',null,'x'.repeat(4097),'SYNTHETIC\nTOKEN'])
    assert.throws(()=>dataCitePageUrl(bad),{code:'PROVIDER_CURSOR_UNVERIFIED'});
});

test('next link cannot change destination, disclosure, page bound or projected fields', () => {
  const mutations=[u=>u.hostname='synthetic.invalid',u=>u.searchParams.set('query','private'),
    u=>u.searchParams.set('page[size]','1000'),u=>u.searchParams.set('fields[dois]','descriptions'),
    u=>u.searchParams.append('api-key','SYNTHETIC'),u=>u.hash='#synthetic',u=>u.username='synthetic'];
  for(const mutate of mutations){const u=dataCitePageUrl('SYNTHETIC_TOKEN');mutate(u);
    assert.throws(()=>verifyDataCiteNextLink(u.href),{code:'PROVIDER_NEXT_DESTINATION_MISMATCH'});}
  assert.throws(()=>verifyDataCiteNextLink(next('1')),{code:'PAGINATION_NO_PROGRESS'});
});

test('strict JSON:API identity and findable state project bibliographic metadata only', () => {
  const projected=minimizeDataCitePage({data:[item(1),item(2)],links:{next:next('SYNTHETIC_NEXT')},
    included:[{private:'SYNTHETIC do not retain'}]});
  assert.equal(projected.records.length,2);assert.equal(projected.nextCursor,'SYNTHETIC_NEXT');
  assert.equal(projected.automaticIngestionAllowed,false);
  assert.equal(projected.records[0].metadata.linked_resource_rights,'unknown_no_fetch');
  assert.equal(projected.records[0].metadata.metadata_rights,'DataCite_deposited_metadata_CC0');
  assert.ok(!JSON.stringify(projected).includes('private'));
  assert.ok(!JSON.stringify(projected).includes('contentUrl'));
  assert.ok(!JSON.stringify(projected).includes('Unverified linked work'));
  assert.equal(projected.records[0].source_kind,undefined);
});

test('ambiguous identity, non-findable record, malformed titles and duplicate DOI fail closed', () => {
  for(const mutate of [i=>i.id='10.1234/other',i=>i.attributes.state='draft',
    i=>i.attributes.titles=[],i=>i.attributes.types.resourceTypeGeneral='Other',
    i=>i.attributes.doi='10.1234/synthetic-1?leak=SYNTHETIC']){
    const i=item(1);mutate(i);assert.throws(()=>minimizeDataCitePage({data:[i],links:{next:null}}),{code:'INVALID_PROVIDER_METADATA'});
  }
  assert.throws(()=>minimizeDataCitePage({data:[item(1),item(1)],links:{next:null}}),{code:'DUPLICATE_PROVIDER_IDENTITY'});
  assert.throws(()=>minimizeDataCitePage({data:[item(1)],links:{next:next('SYNTHETIC_NEXT')}}),{code:'PROVIDER_NEXT_UNEXPECTED'});
  assert.equal(minimizeDataCitePage({data:[item(1)],links:{}}).nextCursor,null);
  assert.throws(()=>minimizeDataCitePage({data:[item(1),item(2),item(3)],links:{next:null}}),{code:'DATACITE_RESPONSE_DATA_INVALID'});
});

test('terminal list response may omit next link; bad shape is classified without retaining content',()=>{
  assert.equal(minimizeDataCitePage({data:[],links:{self:DATACITE_ENDPOINT}}).nextCursor,null);
  assert.throws(()=>minimizeDataCitePage({data:[item(1)]}),{code:'DATACITE_RESPONSE_LINKS_INVALID'});
  assert.throws(()=>minimizeDataCitePage({data:[item(1)],links:{next:4}}),{code:'DATACITE_RESPONSE_NEXT_INVALID'});
});
