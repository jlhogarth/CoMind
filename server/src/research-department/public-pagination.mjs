import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ResearchGateError, PUBLIC_QUESTION, CROSSREF_ENDPOINT, MAX_METADATA_BYTES,
  authorizePublicDispatch, readBoundedProviderJSON, minimizePublicMetadataResponse } from './public-acquisition.mjs';

export const PAGE_SESSION_KEY='RDEP-001-CROSSREF-PAGES-20261130';
const project='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const documentation='https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/';
const sourceDoc='https://docs.google.com/document/d/1WmqICtYFI06mEza5iaUUHT_o-CpeQM4gSl6v4FndksA/edit#'+PAGE_SESSION_KEY;
const hash=raw=>createHash('sha256').update(raw).digest('hex');
const questionHash=hash(PUBLIC_QUESTION);
const cursorValid=cursor=>typeof cursor==='string' && /^[\x21-\x7e]{1,32768}$/.test(cursor);
const empty=()=>({version:1,questionHash,pages:[],complete:false,sourceIngestionAccepted:false});

export function publicPageUrl(cursor) {
  if(!cursorValid(cursor))throw new ResearchGateError('PROVIDER_CURSOR_UNVERIFIED');
  const u=new URL(CROSSREF_ENDPOINT);
  u.searchParams.set('query',PUBLIC_QUESTION);u.searchParams.set('rows','2');
  u.searchParams.set('select','DOI,title,publisher,type');u.searchParams.set('filter','type:journal-article');u.searchParams.set('cursor',cursor);
  return u;
}

function metadataItems(items) {
  if(!Array.isArray(items)||items.length>2)throw new ResearchGateError('INVALID_PROVIDER_RESPONSE');
  return items.length===0?[]:minimizePublicMetadataResponse({message:{items}},2).message.items;
}

// Historical page receipts remain valid after cursor freshness expires. Only a
// new external continuation needs a fresh cursor and current provider authority.
export function verifyPaginationCheckpoint(value) {
  if(value==null)return empty();
  if(value.version!==1||value.questionHash!==questionHash||value.sourceIngestionAccepted!==false
      ||!Array.isArray(value.pages)||value.pages.length<1||value.pages.length>2)throw new ResearchGateError('PAGE_CHECKPOINT_INVALID');
  let cursor='*',ended=false;
  for(const [ordinal,page]of value.pages.entries()) {
    if(ended||typeof page.raw!=='string'||Buffer.byteLength(page.raw)>MAX_METADATA_BYTES
        ||!/^[0-9a-f]{64}$/.test(page.digest??'')||hash(page.raw)!==page.digest)throw new ResearchGateError('PAGE_CHECKPOINT_CHECKSUM_MISMATCH');
    let frame;try{frame=JSON.parse(page.raw);}catch{throw new ResearchGateError('PAGE_CHECKPOINT_INVALID');}
    if(frame.ordinal!==ordinal||frame.requestCursor!==cursor||frame.url!==publicPageUrl(cursor).href
        ||!Number.isFinite(Date.parse(frame.observedAt))||frame.rights!=='unknown_metadata_only'
        ||!/^\d{1,24}$/.test(frame.producer?.runId??'')||!/^[0-9a-f]{40}$/.test(frame.producer?.head??'')
        ||Object.keys(frame.producer).some(k=>!['runId','head'].includes(k)))throw new ResearchGateError('PAGE_CHECKPOINT_INVALID');
    const normalized=metadataItems(frame.items);
    if(JSON.stringify(normalized)!==JSON.stringify(frame.items)
        ||Object.keys(frame).some(k=>!['ordinal','requestCursor','url','observedAt','rights','producer','items','nextCursor'].includes(k)))throw new ResearchGateError('PAGE_CHECKPOINT_INVALID');
    ended=normalized.length<2;
    if(!ended&&!cursorValid(frame.nextCursor))throw new ResearchGateError('PROVIDER_CURSOR_UNVERIFIED');
    if(ended&&frame.nextCursor!==null)throw new ResearchGateError('PAGE_CHECKPOINT_INVALID');
    cursor=frame.nextCursor;
  }
  if(value.complete!==(ended||value.pages.length===2))throw new ResearchGateError('PAGE_CHECKPOINT_INVALID');
  return structuredClone(value);
}

// This is a conservative title-cue screen, not a scientific quality assessment.
// A provider's successful search/transport must never imply research relevance.
export function assessPaginationRelevance(value) {
  const checkpoint=verifyPaginationCheckpoint(value);
  const cues=/\b(?:workflows?|asynchronous|messag(?:e|es|ing)|distributed|checkpoints?|durable|persistent|autonomous|multi[- ]?agent|inter[- ]?agent|software agents?|AI agents?)\b/i;
  const matches=new Set(),unmatched=new Set();
  for(const p of checkpoint.pages)for(const item of JSON.parse(p.raw).items) {
    (cues.test(item.title[0])?matches:unmatched).add(item.DOI);
  }
  return {policyVersion:1,method:'title_cue_screen_not_scientific_review',
    checkpointDigests:checkpoint.pages.map(p=>p.digest),matchingDois:[...matches].sort(),nonMatchingDois:[...unmatched].sort(),
    automaticIngestionAllowed:false,verifiedScientificClaims:0,
    disposition:matches.size?'title_cues_require_further_review':'no_title_cues_do_not_ingest'};
}

async function readSession(queryFn) {
  const result=await queryFn(`SELECT s.id,s.status,s.projection_status,s.projection_ref,s.notes,
    EXISTS(SELECT 1 FROM comind_pm.pm_links l WHERE l.project_id=s.project_id
      AND l.metadata->>'research_session'=s.session_key AND l.metadata->>'producer'='RDEP-001'
      AND l.url=$3 AND l.metadata->>'capture_mode'='write_through'
      AND l.metadata->>'source_type'='official_documentation'
      AND l.metadata->>'evidence_status'='primary_documentation_inspected') AS documentation_captured
    FROM comind_pm.pm_research_sessions s WHERE s.project_id=$1::uuid
      AND s.session_key=$2 AND s.actor='RDEP-001'`,[project,PAGE_SESSION_KEY,documentation]);
  const s=result.rows.length===1?result.rows[0]:null,a=s?.notes?.rdepPageAuthority;
  if(!s||!['open','complete'].includes(s.status)||!['synced','pending'].includes(s.projection_status)||s.projection_ref!==sourceDoc||!s.documentation_captured
      ||a?.version!==1||a.provider!=='crossref'||a.question!==PUBLIC_QUESTION||a.maxPages!==2||a.pageSize!==2
      ||a.filter!=='type:journal-article'
      ||a.mode!=='metadata_discovery_only'||!Number.isFinite(Date.parse(a.initialProjectionVerifiedAt??'')))throw new ResearchGateError('PAGE_CAPTURE_UNVERIFIED');
  const checkpoint=verifyPaginationCheckpoint(s.notes.rdepPagination);
  if(!checkpoint.pages.length&&s.projection_status!=='synced')throw new ResearchGateError('PAGE_CAPTURE_UNVERIFIED');
  if(s.status==='complete'&&(!checkpoint.complete||s.projection_status!=='synced'))throw new ResearchGateError('PAGE_CAPTURE_UNVERIFIED');
  return {session:s,checkpoint};
}

export async function readPublicPagination({queryFn}) {
  if(typeof queryFn!=='function')throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');
  try{return await readSession(queryFn);}catch(e){if(e instanceof ResearchGateError)throw e;throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
}

export async function advancePublicPagination({queryFn,fetchFn=fetch,now=new Date(),execution}) {
  const before=await readPublicPagination({queryFn});
  if(before.checkpoint.complete)return {...before,replayed:true,providerRequests:0};
  if(before.session.status!=='open')throw new ResearchGateError('SOURCE_SESSION_CLOSED');
  if(!/^\d{1,24}$/.test(execution?.runId??'')||!/^[0-9a-f]{40}$/.test(execution?.head??''))throw new ResearchGateError('PAGE_EXECUTION_UNVERIFIED');
  let providers;
  try{providers=await queryFn('SELECT * FROM comind.cm_research_providers WHERE id=$1',['crossref']);}
  catch{throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
  if(providers.rows.length!==1)throw new ResearchGateError('PROVIDER_UNAUTHORIZED');
  // Reuse the exact public question, destination, current entitlement and zero
  // incremental cost checks before adding only the bounded cursor parameter.
  authorizePublicDispatch({classification:'public',question:PUBLIC_QUESTION},providers.rows[0],now,1);
  const ordinal=before.checkpoint.pages.length;
  const prior=ordinal?JSON.parse(before.checkpoint.pages[ordinal-1].raw):null;
  if(prior&&(Date.parse(prior.observedAt)>now.getTime()||now.getTime()-Date.parse(prior.observedAt)>=300000))throw new ResearchGateError('PAGE_CURSOR_STALE');
  const cursor=prior?prior.nextCursor:'*',url=publicPageUrl(cursor);
  let response;
  try{response=await fetchFn(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000)});}
  catch(e){throw new ResearchGateError(['TimeoutError','AbortError'].includes(e?.name)?'PROVIDER_TIMEOUT':'PROVIDER_UNAVAILABLE');}
  if(!response?.ok)throw new ResearchGateError(response?.status===429?'PROVIDER_RATE_LIMITED'
    :[401,403].includes(response?.status)?'PROVIDER_AUTHORIZATION_REJECTED':'PROVIDER_UNAVAILABLE');
  const body=await readBoundedProviderJSON(response),items=metadataItems(body?.message?.items);
  const nextCursor=items.length<2?null:body.message['next-cursor'];
  if(items.length===2&&!cursorValid(nextCursor))throw new ResearchGateError('PROVIDER_CURSOR_UNVERIFIED');
  const known=new Set(before.checkpoint.pages.flatMap(p=>JSON.parse(p.raw).items.map(i=>i.DOI)));
  if(items.length&&items.every(i=>known.has(i.DOI)))throw new ResearchGateError('PAGINATION_NO_PROGRESS');
  const raw=JSON.stringify({ordinal,requestCursor:cursor,url:url.href,observedAt:now.toISOString(),
    rights:'unknown_metadata_only',producer:{runId:execution.runId,head:execution.head},items,nextCursor});
  if(Buffer.byteLength(raw)>MAX_METADATA_BYTES)throw new ResearchGateError('PROVIDER_RESPONSE_TOO_LARGE');
  const checkpoint={...before.checkpoint,pages:[...before.checkpoint.pages,{raw,digest:hash(raw)}],complete:items.length<2||ordinal===1};
  verifyPaginationCheckpoint(checkpoint);
  let updated;
  try{updated=await queryFn(`UPDATE comind_pm.pm_research_sessions SET notes=jsonb_set(notes,'{rdepPagination}',$2::jsonb,true),
    projection_status='pending' WHERE id=$1::uuid AND project_id=$3::uuid AND actor='RDEP-001' AND status='open'
      AND (notes->'rdepPagination') IS NOT DISTINCT FROM $4::jsonb RETURNING id`,
    [before.session.id,JSON.stringify(checkpoint),project,before.session.notes.rdepPagination==null?null:JSON.stringify(before.session.notes.rdepPagination)]);}
  catch{throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
  if(updated.rows.length!==1)throw new ResearchGateError('PAGE_CHECKPOINT_RACE');
  const after=await readPublicPagination({queryFn});
  if(!isDeepStrictEqual(after.checkpoint,checkpoint)||after.session.projection_status!=='pending')throw new ResearchGateError('PAGE_CHECKPOINT_READBACK_MISMATCH');
  return {...after,replayed:false,providerRequests:1};
}
