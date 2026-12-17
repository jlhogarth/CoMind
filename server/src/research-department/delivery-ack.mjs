import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {ResearchGateError} from './public-acquisition.mjs';

export const DELIVERY_SESSION='RDEP-001-DATACITE-TOPIC-20261201';
const PROJECT='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const FIXED_DELIVERIES = Object.freeze({
  original: Object.freeze({
    session: DELIVERY_SESSION, note: 'rdepDelivery', doi: '10.25968/opus-864',
    ref: '3c92ef54-7840-4a10-ab98-9ebb5ea38a54', link: 'da34c8c3-2cf1-465b-82eb-8a62b8393ad8',
    digest: '3a633ac2c9eec99048d13d5132c1b8026abf6264e5b2c51e19220b785baa22ba',
  }),
  managed_retry: Object.freeze({
    session: 'RDEP-001-THIRD-DOI-REVIEW-20261130', note: 'rdepRetryDelivery', doi: '10.3724/sp.j.1087.2009.02312',
    ref: '19837e46-c41c-4b1f-93a0-f543d8490326', link: '1890d71f-d35e-4946-8122-d5f00a54b306',
    digest: '0ceb1ca56a6b2e3250a3b4af868dbe3f2cc1be4ca66f8f6f4886c9d1f6eaafd0',
  }),
});
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fail=code=>{throw new ResearchGateError(code);};

function deliveryBinding(operation) {
  if (!Object.hasOwn(FIXED_DELIVERIES, operation)) fail('DELIVERY_OPERATION_INVALID');
  return FIXED_DELIVERIES[operation];
}

export function verifyDelivery(record, operation = 'original'){
  const {doi:DOI,ref:REF,link:LINK,digest:DIGEST}=deliveryBinding(operation);
  if(record==null)return null;
  if(record.version!==1||record.destination!=='comind_pm.pm_links'||record.sourceDigest!==DIGEST||
      record.refId!==REF||record.linkId!==LINK||record.doi!==DOI||record.state!==
      (record.ack?'ACKNOWLEDGED':'PREPARED')||
      !/^[0-9a-f]{64}$/.test(record.intentDigest??'')||
      record.intentDigest!==hash({destination:record.destination,sourceDigest:record.sourceDigest,
        refId:record.refId,linkId:record.linkId,doi:record.doi})||
      Object.keys(record).sort().join(',')!==
        (record.ack?'ack,destination,doi,intentDigest,linkId,refId,sourceDigest,state,version':
          'destination,doi,intentDigest,linkId,refId,sourceDigest,state,version'))fail('DELIVERY_INVALID');
  if(record.ack){
    const a=record.ack;
    if(a.intentDigest!==record.intentDigest||a.refId!==REF||a.linkId!==LINK||a.sourceDigest!==DIGEST||
        !/^[0-9a-f]{40}$/.test(a.consumerHead??'')||!/^[0-9]{1,24}$/.test(a.consumerRunId??'')||
        Object.keys(a).sort().join(',')!=='consumerHead,consumerRunId,intentDigest,linkId,refId,sourceDigest')
      fail('DELIVERY_ACK_INVALID');
  }
  return structuredClone(record);
}

export async function readDelivery({queryFn,operation='original'}){
  const {doi:DOI,ref:REF,link:LINK,digest:DIGEST,session,note}=deliveryBinding(operation);
  try{
    const {rows}=await queryFn(`SELECT s.id,s.status,s.projection_status,s.notes,
      r.ref_id,r.document_identifier,r.authority_level,r.lifecycle_status,r.metadata AS ref_metadata,
      l.id AS link_id,l.external_id,l.metadata AS link_metadata
      FROM comind_pm.pm_research_sessions s
      JOIN comind.cm_research_refs r ON r.research_session_id=s.id AND r.ref_id=$2::uuid
      JOIN comind_pm.pm_links l ON l.id=$3::uuid AND l.project_id=s.project_id
        AND l.metadata->>'source_ref_id'=r.ref_id::text
      WHERE s.project_id=$1::uuid AND s.session_key=$4 AND s.actor='RDEP-001'`,
      [PROJECT,REF,LINK,session]);
    if(rows.length!==1)fail('DELIVERY_SOURCE_UNAVAILABLE');
    const r=rows[0];
    const sourceReview = r.notes?.rdepThirdSourceAcceptance;
    const verifiedOrigin = operation === 'original'
      ? r.notes?.rdepDataCiteReceipt?.digest === DIGEST &&
        r.ref_metadata?.automatic_ingestion_allowed === false && r.link_metadata?.automatic_ingestion_allowed === false
      : sourceReview?.canonicalRefId === REF && sourceReview.candidateOnly === true &&
        sourceReview.sourceProjectionReadbackVerified === true && sourceReview.oneCanonicalAndOneDeliveryReadback === true &&
        r.ref_metadata?.rights === 'unknown_metadata_only' && r.ref_metadata?.provider === 'crossref' &&
        r.ref_metadata?.scientific_efficacy === 'unverified';
    if(r.status!=='complete'||r.projection_status!=='synced'||!verifiedOrigin||
        r.document_identifier!==DOI||r.external_id!==DOI||
        r.authority_level!=='unverified'||r.lifecycle_status!=='candidate'||
        r.ref_metadata?.source_digest!==DIGEST||r.link_metadata?.source_digest!==DIGEST)
      fail('DELIVERY_SOURCE_MISMATCH');
    return {row:r,delivery:verifyDelivery(r.notes?.[note],operation)};
  }catch(e){if(e instanceof ResearchGateError)throw e;fail('EVIDENCE_STORE_UNAVAILABLE');}
}

export async function prepareDelivery({queryFn,operation='original'}){
  const {doi:DOI,ref:REF,link:LINK,digest:DIGEST,note}=deliveryBinding(operation);
  const prior=await readDelivery({queryFn,operation});
  if(prior.delivery)return {...prior,replayed:true};
  const intent={destination:'comind_pm.pm_links',sourceDigest:DIGEST,refId:REF,linkId:LINK,doi:DOI};
  const delivery={version:1,...intent,intentDigest:hash(intent),state:'PREPARED'};
  let changed;
  try{changed=await queryFn(`UPDATE comind_pm.pm_research_sessions
      SET notes=jsonb_set(notes,ARRAY[$5::text],$2::jsonb,true)
      WHERE id=$1::uuid AND project_id=$3::uuid AND status='complete'
        AND notes->($5::text) IS NULL AND session_key=$4 RETURNING id`,
      [prior.row.id,JSON.stringify(delivery),PROJECT,deliveryBinding(operation).session,note]);}
  catch{fail('EVIDENCE_STORE_UNAVAILABLE');}
  if(changed.rows.length!==1)fail('DELIVERY_RACE');
  const after=await readDelivery({queryFn,operation});
  if(!isDeepStrictEqual(after.delivery,delivery))fail('DELIVERY_READBACK_MISMATCH');
  return {...after,replayed:false};
}

export async function acknowledgeDelivery({queryFn,ack,operation='original'}){
  const {ref:REF,link:LINK,digest:DIGEST,note}=deliveryBinding(operation);
  const prior=await readDelivery({queryFn,operation});
  if(!prior.delivery)fail('DELIVERY_NOT_PREPARED');
  const d=prior.delivery;
  if(!ack||ack.intentDigest!==d.intentDigest||ack.refId!==REF||ack.linkId!==LINK||
      ack.sourceDigest!==DIGEST||!/^[0-9a-f]{40}$/.test(ack.consumerHead??'')||
      !/^[0-9]{1,24}$/.test(ack.consumerRunId??''))fail('DELIVERY_ACK_INVALID');
  if(d.ack){if(!isDeepStrictEqual(d.ack,ack))fail('DELIVERY_ACK_CONFLICT');return {...prior,replayed:true};}
  const next=verifyDelivery({...d,state:'ACKNOWLEDGED',ack},operation);
  let changed;
  try{changed=await queryFn(`UPDATE comind_pm.pm_research_sessions
      SET notes=jsonb_set(notes,ARRAY[$5::text],$2::jsonb,true)
      WHERE id=$1::uuid AND project_id=$3::uuid AND status='complete'
        AND notes->($5::text)=$4::jsonb AND session_key=$6 RETURNING id`,
      [prior.row.id,JSON.stringify(next),PROJECT,JSON.stringify(d),note,deliveryBinding(operation).session]);}
  catch{fail('EVIDENCE_STORE_UNAVAILABLE');}
  if(changed.rows.length!==1)fail('DELIVERY_RACE');
  const after=await readDelivery({queryFn,operation});
  if(!isDeepStrictEqual(after.delivery,next))fail('DELIVERY_READBACK_MISMATCH');
  return {...after,replayed:false};
}
