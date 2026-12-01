import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {ResearchGateError} from './public-acquisition.mjs';

export const DELIVERY_SESSION='RDEP-001-DATACITE-TOPIC-20261201';
const PROJECT='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const DOI='10.25968/opus-864';
const REF='3c92ef54-7840-4a10-ab98-9ebb5ea38a54';
const LINK='da34c8c3-2cf1-465b-82eb-8a62b8393ad8';
const DIGEST='3a633ac2c9eec99048d13d5132c1b8026abf6264e5b2c51e19220b785baa22ba';
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const fail=code=>{throw new ResearchGateError(code);};

export function verifyDelivery(record){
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

export async function readDelivery({queryFn}){
  try{
    const {rows}=await queryFn(`SELECT s.id,s.status,s.projection_status,s.notes,
      r.ref_id,r.document_identifier,r.authority_level,r.lifecycle_status,r.metadata AS ref_metadata,
      l.id AS link_id,l.external_id,l.metadata AS link_metadata
      FROM comind_pm.pm_research_sessions s
      JOIN comind.cm_research_refs r ON r.research_session_id=s.id AND r.ref_id=$2::uuid
      JOIN comind_pm.pm_links l ON l.id=$3::uuid AND l.project_id=s.project_id
        AND l.metadata->>'source_ref_id'=r.ref_id::text
      WHERE s.project_id=$1::uuid AND s.session_key=$4 AND s.actor='RDEP-001'`,
      [PROJECT,REF,LINK,DELIVERY_SESSION]);
    if(rows.length!==1)fail('DELIVERY_SOURCE_UNAVAILABLE');
    const r=rows[0];
    if(r.status!=='complete'||r.projection_status!=='synced'||
        r.notes?.rdepDataCiteReceipt?.digest!==DIGEST||r.document_identifier!==DOI||r.external_id!==DOI||
        r.authority_level!=='unverified'||r.lifecycle_status!=='candidate'||
        r.ref_metadata?.source_digest!==DIGEST||r.link_metadata?.source_digest!==DIGEST||
        r.ref_metadata?.automatic_ingestion_allowed!==false||r.link_metadata?.automatic_ingestion_allowed!==false)
      fail('DELIVERY_SOURCE_MISMATCH');
    return {row:r,delivery:verifyDelivery(r.notes?.rdepDelivery)};
  }catch(e){if(e instanceof ResearchGateError)throw e;fail('EVIDENCE_STORE_UNAVAILABLE');}
}

export async function prepareDelivery({queryFn}){
  const prior=await readDelivery({queryFn});
  if(prior.delivery)return {...prior,replayed:true};
  const intent={destination:'comind_pm.pm_links',sourceDigest:DIGEST,refId:REF,linkId:LINK,doi:DOI};
  const delivery={version:1,...intent,intentDigest:hash(intent),state:'PREPARED'};
  let changed;
  try{changed=await queryFn(`UPDATE comind_pm.pm_research_sessions
      SET notes=jsonb_set(notes,'{rdepDelivery}',$2::jsonb,true)
      WHERE id=$1::uuid AND project_id=$3::uuid AND status='complete'
        AND notes->'rdepDelivery' IS NULL RETURNING id`,
      [prior.row.id,JSON.stringify(delivery),PROJECT]);}
  catch{fail('EVIDENCE_STORE_UNAVAILABLE');}
  if(changed.rows.length!==1)fail('DELIVERY_RACE');
  const after=await readDelivery({queryFn});
  if(!isDeepStrictEqual(after.delivery,delivery))fail('DELIVERY_READBACK_MISMATCH');
  return {...after,replayed:false};
}

export async function acknowledgeDelivery({queryFn,ack}){
  const prior=await readDelivery({queryFn});
  if(!prior.delivery)fail('DELIVERY_NOT_PREPARED');
  const d=prior.delivery;
  if(!ack||ack.intentDigest!==d.intentDigest||ack.refId!==REF||ack.linkId!==LINK||
      ack.sourceDigest!==DIGEST||!/^[0-9a-f]{40}$/.test(ack.consumerHead??'')||
      !/^[0-9]{1,24}$/.test(ack.consumerRunId??''))fail('DELIVERY_ACK_INVALID');
  if(d.ack){if(!isDeepStrictEqual(d.ack,ack))fail('DELIVERY_ACK_CONFLICT');return {...prior,replayed:true};}
  const next=verifyDelivery({...d,state:'ACKNOWLEDGED',ack});
  let changed;
  try{changed=await queryFn(`UPDATE comind_pm.pm_research_sessions
      SET notes=jsonb_set(notes,'{rdepDelivery}',$2::jsonb,true)
      WHERE id=$1::uuid AND project_id=$3::uuid AND status='complete'
        AND notes->'rdepDelivery'=$4::jsonb RETURNING id`,
      [prior.row.id,JSON.stringify(next),PROJECT,JSON.stringify(d)]);}
  catch{fail('EVIDENCE_STORE_UNAVAILABLE');}
  if(changed.rows.length!==1)fail('DELIVERY_RACE');
  const after=await readDelivery({queryFn});
  if(!isDeepStrictEqual(after.delivery,next))fail('DELIVERY_READBACK_MISMATCH');
  return {...after,replayed:false};
}
