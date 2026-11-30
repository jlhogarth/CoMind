import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ResearchGateError, PUBLIC_QUESTION, CROSSREF_ENDPOINT, MAX_METADATA_BYTES,
  authorizePublicDispatch, readBoundedProviderJSON, minimizePublicMetadataResponse } from './public-acquisition.mjs';

export const TOPIC_SESSION_KEY='RDEP-001-CROSSREF-TOPIC-20261130';
const project='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const sourceBook='https://docs.google.com/document/d/1WmqICtYFI06mEza5iaUUHT_o-CpeQM4gSl6v4FndksA/edit#'+TOPIC_SESSION_KEY;
const docs=['https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/',
  'https://www.crossref.org/documentation/retrieve-metadata/rest-api/rest-api-filters/',
  'https://community.crossref.org/t/changes-to-cursors-filtering-and-sorting-in-the-rest-api/16246'];
const sha=raw=>createHash('sha256').update(raw).digest('hex');

export function topicalQueryUrl() {
  const url=new URL(CROSSREF_ENDPOINT);
  url.searchParams.set('query.bibliographic',PUBLIC_QUESTION);
  url.searchParams.set('rows','3');
  url.searchParams.set('select','DOI,title,publisher,type');
  url.searchParams.set('filter','type:journal-article');
  return url;
}

export function verifyTopicalReceipt(receipt) {
  if(receipt==null)return null;
  if(receipt.version!==1||receipt.url!==topicalQueryUrl().href||receipt.questionHash!==sha(PUBLIC_QUESTION)
      ||receipt.rights!=='unknown_metadata_only'||receipt.automaticIngestionAllowed!==false
      ||!/^\d{1,24}$/.test(receipt.producer?.runId??'')||!/^[0-9a-f]{40}$/.test(receipt.producer?.head??'')
      ||Object.keys(receipt.producer).some(k=>!['runId','head'].includes(k))
      ||typeof receipt.raw!=='string'||Buffer.byteLength(receipt.raw)>MAX_METADATA_BYTES
      ||!/^[0-9a-f]{64}$/.test(receipt.digest??'')||sha(receipt.raw)!==receipt.digest
      ||!Number.isFinite(Date.parse(receipt.observedAt??''))
      ||Object.keys(receipt).some(k=>!['version','url','questionHash','rights','automaticIngestionAllowed','producer','raw','digest','observedAt'].includes(k))) {
    throw new ResearchGateError('TOPIC_RECEIPT_INVALID');
  }
  let body;try{body=JSON.parse(receipt.raw);}catch{throw new ResearchGateError('TOPIC_RECEIPT_INVALID');}
  const normalized=minimizePublicMetadataResponse(body,3);
  if(JSON.stringify(normalized)!==JSON.stringify(body))throw new ResearchGateError('TOPIC_RECEIPT_INVALID');
  const dois=normalized.message.items.map(i=>i.DOI);
  if(new Set(dois).size!==dois.length)throw new ResearchGateError('DUPLICATE_PROVIDER_IDENTITY');
  return structuredClone(receipt);
}

function verifyAttempt(attempt) {
  if(attempt==null)return null;
  if(attempt.version!==1||attempt.state!=='DISPATCH_PREPARED'||attempt.url!==topicalQueryUrl().href
      ||attempt.questionHash!==sha(PUBLIC_QUESTION)||!/^\d{1,24}$/.test(attempt.producer?.runId??'')
      ||!/^[0-9a-f]{40}$/.test(attempt.producer?.head??'')
      ||Object.keys(attempt.producer).some(k=>!['runId','head'].includes(k))
      ||!Number.isFinite(Date.parse(attempt.observedAt??''))
      ||Object.keys(attempt).some(k=>!['version','state','url','questionHash','producer','observedAt'].includes(k))) {
    throw new ResearchGateError('TOPIC_ATTEMPT_INVALID');
  }
  return structuredClone(attempt);
}

export function assessTopicalReceipt(receipt) {
  verifyTopicalReceipt(receipt);
  const titles=JSON.parse(receipt.raw).message.items;
  const cues=/\b(?:workflows?|asynchronous|messag(?:e|es|ing)|distributed|checkpoints?|durable|persistent|autonomous|multi[- ]?agent|inter[- ]?agent|software agents?|AI agents?)\b/i;
  return {method:'title_cue_screen_not_scientific_review',matchingDois:titles.filter(i=>cues.test(i.title[0])).map(i=>i.DOI),
    nonMatchingDois:titles.filter(i=>!cues.test(i.title[0])).map(i=>i.DOI),
    automaticIngestionAllowed:false,verifiedScientificClaims:0,sourceIngestionAccepted:false};
}

async function readSession(queryFn) {
  const {rows}=await queryFn(`SELECT s.id,s.status,s.projection_status,s.projection_ref,s.notes,
    (SELECT count(*)::integer FROM comind_pm.pm_links l WHERE l.project_id=s.project_id
      AND l.metadata->>'research_session'=s.session_key AND l.metadata->>'producer'='RDEP-001'
      AND l.metadata->>'capture_mode'='write_through' AND l.metadata->>'source_type'='official_documentation'
      AND l.metadata->>'evidence_status'='primary_documentation_inspected'
      AND l.url=ANY($3::text[])) AS documentation_count
    FROM comind_pm.pm_research_sessions s WHERE s.project_id=$1::uuid AND s.session_key=$2 AND s.actor='RDEP-001'`,
    [project,TOPIC_SESSION_KEY,docs]);
  const s=rows.length===1?rows[0]:null,a=s?.notes?.rdepTopicAuthority;
  if(!s||!['open','complete'].includes(s.status)||!['synced','pending'].includes(s.projection_status)
      ||s.projection_ref!==sourceBook||s.documentation_count!==3||a?.version!==1||a.provider!=='crossref'
      ||a.question!==PUBLIC_QUESTION||a.queryMethod!=='query.bibliographic'
      ||a.maxNewProviderGETs!==1||a.automaticIngestionAllowed!==false
      ||a.sourcePreparationVerified!==true||!Number.isFinite(Date.parse(a.initialProjectionVerifiedAt??''))) {
    throw new ResearchGateError('TOPIC_CAPTURE_UNVERIFIED');
  }
  const receipt=verifyTopicalReceipt(s.notes.rdepTopicReceipt);
  const attempt=verifyAttempt(s.notes.rdepTopicAttempt);
  if(receipt&&attempt&&!isDeepStrictEqual(receipt.producer,attempt.producer))throw new ResearchGateError('TOPIC_ATTEMPT_CONFLICT');
  if(!receipt&&s.projection_status!=='synced')throw new ResearchGateError('TOPIC_CAPTURE_UNVERIFIED');
  return {session:s,receipt,attempt};
}

export async function readTopicalReceipt({queryFn}) {
  if(typeof queryFn!=='function')throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');
  try{return await readSession(queryFn);}catch(e){if(e instanceof ResearchGateError)throw e;throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
}

export async function advanceTopicalQuery({queryFn,fetchFn=fetch,now=new Date(),execution}) {
  const before=await readTopicalReceipt({queryFn});
  if(before.receipt)return {...before,replayed:true,providerRequests:0};
  // A prepared GET may have left the process before its response was known.
  // Never refetch that uncertain attempt on a replacement process.
  if(before.attempt)throw new ResearchGateError('TOPIC_ATTEMPT_UNCERTAIN');
  if(before.session.status!=='open'||!/^\d{1,24}$/.test(execution?.runId??'')||!/^[0-9a-f]{40}$/.test(execution?.head??''))
    throw new ResearchGateError('TOPIC_EXECUTION_UNVERIFIED');
  let providers;
  try{providers=await queryFn('SELECT * FROM comind.cm_research_providers WHERE id=$1',['crossref']);}
  catch{throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
  if(providers.rows.length!==1)throw new ResearchGateError('PROVIDER_UNAUTHORIZED');
  authorizePublicDispatch({classification:'public',question:PUBLIC_QUESTION},providers.rows[0],now,2);
  const url=topicalQueryUrl();
  const attempt={version:1,state:'DISPATCH_PREPARED',url:url.href,questionHash:sha(PUBLIC_QUESTION),
    producer:{runId:execution.runId,head:execution.head},observedAt:now.toISOString()};
  let prepared;
  try{prepared=await queryFn(`UPDATE comind_pm.pm_research_sessions SET notes=jsonb_set(notes,'{rdepTopicAttempt}',$2::jsonb,true)
    WHERE id=$1::uuid AND project_id=$3::uuid AND actor='RDEP-001' AND status='open'
    AND notes->'rdepTopicAttempt' IS NULL AND notes->'rdepTopicReceipt' IS NULL RETURNING id`,
    [before.session.id,JSON.stringify(attempt),project]);}
  catch{throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
  if(prepared.rows.length!==1)throw new ResearchGateError('TOPIC_CHECKPOINT_RACE');
  const confirmed=await readTopicalReceipt({queryFn});
  if(!isDeepStrictEqual(confirmed.attempt,attempt)||confirmed.receipt)throw new ResearchGateError('TOPIC_ATTEMPT_READBACK_MISMATCH');
  let response;
  try{response=await fetchFn(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000)});}
  catch(e){throw new ResearchGateError(['TimeoutError','AbortError'].includes(e?.name)?'PROVIDER_TIMEOUT':'PROVIDER_UNAVAILABLE');}
  if(!response?.ok)throw new ResearchGateError(response?.status===429?'PROVIDER_RATE_LIMITED'
    :[401,403].includes(response?.status)?'PROVIDER_AUTHORIZATION_REJECTED':'PROVIDER_UNAVAILABLE');
  const body=await readBoundedProviderJSON(response);
  const normalized=minimizePublicMetadataResponse(body,3);
  const raw=JSON.stringify(normalized);
  const receipt={version:1,url:url.href,questionHash:sha(PUBLIC_QUESTION),rights:'unknown_metadata_only',
    automaticIngestionAllowed:false,producer:{runId:execution.runId,head:execution.head},raw,digest:sha(raw),observedAt:now.toISOString()};
  verifyTopicalReceipt(receipt);
  let update;
  try{update=await queryFn(`UPDATE comind_pm.pm_research_sessions SET notes=jsonb_set(notes,'{rdepTopicReceipt}',$2::jsonb,true),
    projection_status='pending' WHERE id=$1::uuid AND project_id=$3::uuid AND actor='RDEP-001' AND status='open'
    AND notes->'rdepTopicReceipt' IS NULL AND notes->'rdepTopicAttempt'=$4::jsonb RETURNING id`,
    [before.session.id,JSON.stringify(receipt),project,JSON.stringify(attempt)]);}
  catch{throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
  if(update.rows.length!==1)throw new ResearchGateError('TOPIC_CHECKPOINT_RACE');
  const after=await readTopicalReceipt({queryFn});
  if(!isDeepStrictEqual(after.receipt,receipt)||after.session.projection_status!=='pending')throw new ResearchGateError('TOPIC_READBACK_MISMATCH');
  return {...after,replayed:false,providerRequests:1};
}
