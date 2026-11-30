import assert from 'node:assert/strict';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { readTopicalReceipt,assessTopicalReceipt,TOPIC_SESSION_KEY } from '../src/research-department/public-topical.mjs';

const {pool,scopedQuery}=openRdepHostedTestContext({readOnly:true});
try {
  const {session,receipt}=await readTopicalReceipt({queryFn:scopedQuery});
  assert.ok(receipt,'No accepted topical metadata receipt');
  const outcome=assessTopicalReceipt(receipt);
  const records=JSON.parse(receipt.raw).message.items;
  assert.equal(outcome.matchingDois.length+outcome.nonMatchingDois.length,records.length);
  assert.equal(outcome.automaticIngestionAllowed,false);
  assert.equal(outcome.verifiedScientificClaims,0);
  process.stdout.write(JSON.stringify({receipt:'RDEP-001_TOPIC_CONSUMER_ACK',sessionKey:TOPIC_SESSION_KEY,
    originalProducer:receipt.producer,digest:receipt.digest,records:records.length,
    matchingTitleCues:outcome.matchingDois.length,nonMatchingTitles:outcome.nonMatchingDois.length,
    sessionStatus:session.status,projectionStatus:session.projection_status,
    automaticIngestionAllowed:false,verifiedScientificClaims:0,sourceIngestionAccepted:false})+'\n');
} finally {await pool.end();}
