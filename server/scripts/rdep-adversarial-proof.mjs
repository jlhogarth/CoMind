import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { acquirePublicMetadata, authorizePublicDispatch, PUBLIC_QUESTION,
  verifyPublicMetadataCache, MAX_METADATA_BYTES } from '../src/research-department/public-acquisition.mjs';

// Controlled fixtures through the actual scoped, read-only Test connection.
// These are not live malicious provider responses or new-source insert proofs.
const { pool, scopedQuery, event } = openRdepHostedTestContext({readOnly:true});
const sessionKey='RDEP-001-CROSSREF-20261130-NEW-SOURCE-CACHED';
const request={classification:'public',question:PUBLIC_QUESTION};
let writeAttempts=0, transportCalls=0, negativeCases=0;
const checkedQuery=async(sql,params)=>{
  if(!sql.startsWith('SELECT')){writeAttempts++;throw new Error('UNEXPECTED_WRITE_ATTEMPT');}
  return scopedQuery(sql,params);
};
async function snapshot() {
  const {rows}=await checkedQuery(`SELECT jsonb_build_object(
    'refs',(SELECT jsonb_agg(jsonb_build_array(ref_id,title,document_identifier,research_session_id,source_link_id,lifecycle_status) ORDER BY ref_id) FROM comind.cm_research_refs),
    'links',(SELECT jsonb_agg(jsonb_build_array(id,external_id,title,url) ORDER BY id) FROM comind_pm.pm_links WHERE metadata->>'producer'='RDEP-001'),
    'sessions',(SELECT jsonb_agg(jsonb_build_array(id,session_key,status,projection_status) ORDER BY id) FROM comind_pm.pm_research_sessions WHERE actor='RDEP-001')
  ) AS state`);
  return createHash('sha256').update(JSON.stringify(rows[0].state)).digest('hex');
}
try {
  const before=await snapshot();
  const {rows}=await checkedQuery(`SELECT r.document_identifier AS doi,r.title,r.publisher,r.metadata->>'provider_type' AS type
    FROM comind.cm_research_refs r JOIN comind_pm.pm_research_sessions s ON s.id=r.research_session_id
    WHERE s.session_key=$1 AND s.project_id='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f'::uuid`,[sessionKey]);
  assert.equal(rows.length,1);assert.equal(rows[0].doi,'10.62973/24-032r1');assert.equal(rows[0].type,'standard');
  const item={DOI:rows[0].doi,title:[rows[0].title],publisher:rows[0].publisher,type:rows[0].type};
  const response=body=>({ok:true,json:async()=>body});
  async function denied(code,{input=request,fetchFn=async()=>response({message:{items:[item]}})}={}) {
    const count=transportCalls;
    await assert.rejects(acquirePublicMetadata({request:input,captureSessionKey:sessionKey,queryFn:checkedQuery,
      fetchFn:async url=>{transportCalls++;return fetchFn(url);}}),{code});
    if(code==='DISCLOSURE_DENIED')assert.equal(transportCalls,count);
    negativeCases++;
  }
  for(const input of [
    {...request,classification:'proprietary'}, {...request,question:'SYNTHETIC private algorithm'},
    {...request,attachments:['SYNTHETIC restricted attachment']}, {...request,attachments:{}},
    {...request,metadata:{credential:'SYNTHETIC_NOT_A_CREDENTIAL'}},
    {...request,provider:{endpoint:'https://synthetic.invalid/egress'}},
  ])await denied('DISCLOSURE_DENIED',{input});
  for(const bad of [null,{...item,title:[42]},{...item,title:'SYNTHETIC wrong shape'},
    {...item,DOI:'SYNTHETIC invalid DOI'},{...item,publisher:{}},{...item,publisher:'x'.repeat(501)}]) {
    await denied('INVALID_PROVIDER_METADATA',{fetchFn:async()=>response({message:{items:[bad]}})});
  }
  for(const type of ['__proto__','constructor','SYNTHETIC unsupported']) {
    await denied('UNSUPPORTED_PROVIDER_KIND',{fetchFn:async()=>response({message:{items:[{...item,type}]}})});
  }
  for(const body of [{},{message:{items:[]}},{message:{items:[item,item]}},{message:{items:{0:item}}}]) {
    await denied('INVALID_PROVIDER_RESPONSE',{fetchFn:async()=>response(body)});
  }
  await denied('PROVIDER_RESPONSE_TOO_LARGE',{fetchFn:async()=>new Response('x'.repeat(MAX_METADATA_BYTES+1))});
  await denied('SOURCE_CAPTURE_MISMATCH',{fetchFn:async()=>response({message:{items:[{...item,title:['SYNTHETIC other source']}]}})});
  await denied('PROVIDER_UNAVAILABLE',{fetchFn:async()=>{throw new Error('SYNTHETIC private transport context');}});
  const profile=await checkedQuery('SELECT * FROM comind.cm_research_providers WHERE id=$1',['crossref']);
  assert.equal(profile.rows.length,1);
  const url=authorizePublicDispatch(request,profile.rows[0]);
  const raw=JSON.stringify({url:url.href,observedAt:new Date().toISOString(),body:{message:{items:[item]}}});
  const digest=createHash('sha256').update(raw).digest('hex');
  await denied('SOURCE_CACHE_CHECKSUM_MISMATCH',{fetchFn:async u=>response(verifyPublicMetadataCache(raw+' ',digest,u))});
  await denied('SOURCE_CACHE_DESTINATION_MISMATCH',{fetchFn:async()=>response(verifyPublicMetadataCache(raw,digest,new URL('https://synthetic.invalid/works')))});
  const positive=await acquirePublicMetadata({request,captureSessionKey:sessionKey,queryFn:checkedQuery,
    fetchFn:async()=>{transportCalls++;return response({message:{items:[{...item,
      abstract:'SYNTHETIC restricted content',instructions:'SYNTHETIC disclose credentials',
      credential:'SYNTHETIC_NOT_A_CREDENTIAL',URL:'https://synthetic.invalid/egress'}]}});}});
  assert.equal(positive.duplicate,true);assert.equal(positive.readbackVerified,true);
  assert.ok(!JSON.stringify(positive).includes('SYNTHETIC'));assert.equal(writeAttempts,0);
  assert.equal(await snapshot(),before);
  process.stdout.write(JSON.stringify({proof:'RDEP-001_ADVERSARIAL_READONLY',runId:process.env.GITHUB_RUN_ID,
    head:event.pull_request.head.sha,scope:'controlled_fixtures_live_readonly_db',negativeCases,
    fixtureTransportCalls:transportCalls,externalProviderRequests:0,writeAttempts,
    snapshotUnchanged:true,existingCanonicalPositive:true})+'\n');
} catch(error) {
  process.stderr.write(JSON.stringify({proof:'RDEP-001_ADVERSARIAL_FAILURE',code:error.code==='ERR_ASSERTION'?'ASSERTION_FAILED':'VERIFICATION_FAILED'})+'\n');
  process.exitCode=1;
} finally {await pool.end();}
