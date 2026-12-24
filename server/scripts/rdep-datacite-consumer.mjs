import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { readDataCiteReceipt,DATACITE_SESSION_KEY } from '../src/research-department/datacite-live.mjs';

const {pool,scopedQuery}=openRdepHostedTestContext({readOnly:true});
try {
  const {session,receipt}=await readDataCiteReceipt({queryFn:scopedQuery});
  assert.ok(receipt);
  assert.equal(createHash('sha256').update(receipt.raw).digest('hex'),receipt.digest);
  const frame=JSON.parse(receipt.raw);
  assert.ok(frame.records.length<=2);
  assert.ok(frame.records.every(r=>r.metadata.provider==='datacite' &&
    r.metadata.metadata_rights==='DataCite_deposited_metadata_CC0' &&
    r.metadata.linked_resource_rights==='unknown_no_fetch' &&
    r.lifecycle_status==='candidate' && r.authority_level==='unverified'));
  assert.equal(frame.automaticIngestionAllowed,false);
  process.stdout.write(JSON.stringify({receipt:'RDEP-001_DATACITE_CONSUMER_ACK',sessionKey:DATACITE_SESSION_KEY,
    originalProducer:receipt.producer,digest:receipt.digest,records:frame.records.length,
    sessionStatus:session.status,projectionStatus:session.projection_status,
    providerRequests:0,automaticIngestionAllowed:false,verifiedScientificClaims:0})+'\n');
}finally{await pool.end();}
