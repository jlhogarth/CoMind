import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ResearchGateError,MAX_METADATA_BYTES,readBoundedProviderJSON } from './public-acquisition.mjs';
import { authorizeDataCiteTestDispatch,dataCitePageUrl,minimizeDataCitePage,DATACITE_QUESTION } from './datacite-adapter.mjs';

export const DATACITE_SESSION_KEY='RDEP-001-DATACITE-TOPIC-20261201';
const project='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const sourceBook='https://docs.google.com/document/d/1WmqICtYFI06mEza5iaUUHT_o-CpeQM4gSl6v4FndksA/edit#'+DATACITE_SESSION_KEY;
const docs=['https://support.datacite.org/docs/api','https://support.datacite.org/docs/datacite-data-file-use-policy',
  'https://datacite.org/fees/','https://support.datacite.org/docs/rate-limit'];
const sha=x=>createHash('sha256').update(x).digest('hex');

function verifyAttempt(attempt) {
  if(attempt==null)return null;
  if(attempt.version!==1||attempt.state!=='DISPATCH_PREPARED'||attempt.url!==dataCitePageUrl('1').href||
      attempt.questionHash!==sha(DATACITE_QUESTION)||!/^[0-9a-f]{40}$/.test(attempt.producer?.head??'')||
      !/^\d{1,24}$/.test(attempt.producer?.runId??'')||!Number.isFinite(Date.parse(attempt.observedAt??''))||
      Object.keys(attempt).some(k=>!['version','state','url','questionHash','producer','observedAt'].includes(k)))
    throw new ResearchGateError('DATACITE_ATTEMPT_INVALID');
  return structuredClone(attempt);
}

export function verifyDataCiteReceipt(receipt) {
  if(receipt==null)return null;
  if(receipt.version!==1||receipt.url!==dataCitePageUrl('1').href||receipt.questionHash!==sha(DATACITE_QUESTION)||
      receipt.rights!=='deposited_metadata_CC0_linked_resource_unknown'||receipt.automaticIngestionAllowed!==false||
      !/^[0-9a-f]{40}$/.test(receipt.producer?.head??'')||!/^\d{1,24}$/.test(receipt.producer?.runId??'')||
      typeof receipt.raw!=='string'||Buffer.byteLength(receipt.raw)>MAX_METADATA_BYTES||
      !/^[0-9a-f]{64}$/.test(receipt.digest??'')||sha(receipt.raw)!==receipt.digest||
      !Number.isFinite(Date.parse(receipt.observedAt??''))||
      Object.keys(receipt).some(k=>!['version','url','questionHash','rights','automaticIngestionAllowed','producer','raw','digest','observedAt','providerBodyDigest'].includes(k))||
      !/^[0-9a-f]{64}$/.test(receipt.providerBodyDigest??''))throw new ResearchGateError('DATACITE_RECEIPT_INVALID');
  let projected;try{projected=JSON.parse(receipt.raw);}catch{throw new ResearchGateError('DATACITE_RECEIPT_INVALID');}
  if(!Array.isArray(projected.records)||projected.records.length>2||projected.metadataOnly!==true||
      projected.automaticIngestionAllowed!==false||typeof projected.nextCursor!=='string'&&projected.nextCursor!==null||
      Object.keys(projected).sort().join(',')!=='automaticIngestionAllowed,metadataOnly,nextCursor,records'||
      new Set(projected.records.map(x=>x.document_identifier)).size!==projected.records.length||
      projected.records.some(x=>typeof x.document_identifier!=='string'||
        !/^10\.\d{4,9}\/[\w.()/:;+-]+$/i.test(x.document_identifier)||
        typeof x.title!=='string'||!x.title||x.title.length>500||
        x.url!==`https://doi.org/${encodeURIComponent(x.document_identifier)}`||
        Object.keys(x).sort().join(',')!=='authority_level,document_identifier,lifecycle_status,metadata,publisher,title,url'||
        x.metadata?.provider!=='datacite'||
        x.metadata?.metadata_rights!=='DataCite_deposited_metadata_CC0'||
        x.metadata?.linked_resource_rights!=='unknown_no_fetch'||x.authority_level!=='unverified'||
        x.lifecycle_status!=='candidate'))throw new ResearchGateError('DATACITE_RECEIPT_INVALID');
  return structuredClone(receipt);
}

export async function readDataCiteReceipt({queryFn}) {
  if(typeof queryFn!=='function')throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');
  try {
    const {rows}=await queryFn(`SELECT s.id,s.status,s.projection_status,s.projection_ref,s.notes,
      (SELECT count(*)::int FROM comind_pm.pm_links l WHERE l.project_id=s.project_id
        AND l.metadata->>'research_session'=s.session_key AND l.metadata->>'producer'='RDEP-001'
        AND l.metadata->>'capture_mode'='write_through' AND l.metadata->>'source_type'='official_documentation'
        AND l.metadata->>'evidence_status'='primary_documentation_inspected' AND l.url=ANY($3::text[])) AS documentation_count
      FROM comind_pm.pm_research_sessions s WHERE s.project_id=$1::uuid AND s.session_key=$2 AND s.actor='RDEP-001'`,
      [project,DATACITE_SESSION_KEY,docs]);
    const s=rows.length===1?rows[0]:null,a=s?.notes?.rdepDataCiteAuthority;
    if(!s||!['open','complete'].includes(s.status)||!['synced','pending'].includes(s.projection_status)||
        s.projection_ref!==sourceBook||s.documentation_count!==4||
        s.notes?.officialDocsCaptured?.sourceRunBookReadback!==true||a?.version!==1||
        a.provider!=='datacite'||a.question!==DATACITE_QUESTION||a.maxNewProviderGETs!==1||
        a.automaticIngestionAllowed!==false||a.sourcePreparationVerified!==true)
      throw new ResearchGateError('DATACITE_CAPTURE_UNVERIFIED');
    const receipt=verifyDataCiteReceipt(s.notes.rdepDataCiteReceipt),attempt=verifyAttempt(s.notes.rdepDataCiteAttempt);
    if(receipt&&attempt&&!isDeepStrictEqual(receipt.producer,attempt.producer))throw new ResearchGateError('DATACITE_ATTEMPT_CONFLICT');
    if(!receipt&&s.projection_status!=='synced')throw new ResearchGateError('DATACITE_CAPTURE_UNVERIFIED');
    return {session:s,receipt,attempt};
  }catch(e){if(e instanceof ResearchGateError)throw e;throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
}

export async function advanceDataCiteQuery({queryFn,fetchFn=fetch,now=new Date(),execution}) {
  const before=await readDataCiteReceipt({queryFn});
  if(before.receipt)return {...before,replayed:true,providerRequests:0};
  if(before.attempt)throw new ResearchGateError('DATACITE_ATTEMPT_UNCERTAIN');
  if(before.session.status!=='open'||!/^\d{1,24}$/.test(execution?.runId??'')||
      !/^[0-9a-f]{40}$/.test(execution?.head??''))throw new ResearchGateError('DATACITE_EXECUTION_UNVERIFIED');
  let providers;try{providers=await queryFn('SELECT * FROM comind.cm_research_providers WHERE id=$1',['datacite']);}
  catch{throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
  if(providers.rows.length!==1)throw new ResearchGateError('PROVIDER_UNAUTHORIZED');
  const url=authorizeDataCiteTestDispatch(providers.rows[0],now);
  const attempt={version:1,state:'DISPATCH_PREPARED',url:url.href,questionHash:sha(DATACITE_QUESTION),
    producer:{runId:execution.runId,head:execution.head},observedAt:now.toISOString()};
  let prepared;try{prepared=await queryFn(`UPDATE comind_pm.pm_research_sessions SET notes=jsonb_set(notes,'{rdepDataCiteAttempt}',$2::jsonb,true)
    WHERE id=$1::uuid AND project_id=$3::uuid AND actor='RDEP-001' AND status='open'
      AND notes->'rdepDataCiteAttempt' IS NULL AND notes->'rdepDataCiteReceipt' IS NULL RETURNING id`,
    [before.session.id,JSON.stringify(attempt),project]);}catch{throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
  if(prepared.rows.length!==1)throw new ResearchGateError('DATACITE_CHECKPOINT_RACE');
  const confirmed=await readDataCiteReceipt({queryFn});
  if(!isDeepStrictEqual(confirmed.attempt,attempt)||confirmed.receipt)throw new ResearchGateError('DATACITE_ATTEMPT_READBACK_MISMATCH');
  let response;try{response=await fetchFn(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{'User-Agent':'CoMind-RDEP-001/1.0 (https://github.com/jlhogarth/CoMind)'}});}
  catch(e){throw new ResearchGateError(['TimeoutError','AbortError'].includes(e?.name)?'PROVIDER_TIMEOUT':'PROVIDER_UNAVAILABLE');}
  if(!response?.ok)throw new ResearchGateError(response?.status===429?'PROVIDER_RATE_LIMITED':
    [401,403].includes(response?.status)?'PROVIDER_AUTHORIZATION_REJECTED':'PROVIDER_UNAVAILABLE');
  const body=await readBoundedProviderJSON(response),projected=minimizeDataCitePage(body,'1'),raw=JSON.stringify(projected);
  const receipt={version:1,url:url.href,questionHash:sha(DATACITE_QUESTION),
    rights:'deposited_metadata_CC0_linked_resource_unknown',automaticIngestionAllowed:false,
    producer:{runId:execution.runId,head:execution.head},raw,digest:sha(raw),
    providerBodyDigest:sha(JSON.stringify(body)),observedAt:now.toISOString()};
  verifyDataCiteReceipt(receipt);
  let update;try{update=await queryFn(`UPDATE comind_pm.pm_research_sessions SET notes=jsonb_set(notes,'{rdepDataCiteReceipt}',$2::jsonb,true),
    projection_status='pending' WHERE id=$1::uuid AND project_id=$3::uuid AND actor='RDEP-001' AND status='open'
      AND notes->'rdepDataCiteReceipt' IS NULL AND notes->'rdepDataCiteAttempt'=$4::jsonb RETURNING id`,
    [before.session.id,JSON.stringify(receipt),project,JSON.stringify(attempt)]);}catch{throw new ResearchGateError('EVIDENCE_STORE_UNAVAILABLE');}
  if(update.rows.length!==1)throw new ResearchGateError('DATACITE_CHECKPOINT_RACE');
  const after=await readDataCiteReceipt({queryFn});
  if(!isDeepStrictEqual(after.receipt,receipt)||after.session.projection_status!=='pending')
    throw new ResearchGateError('DATACITE_READBACK_MISMATCH');
  return {...after,replayed:false,providerRequests:1};
}
