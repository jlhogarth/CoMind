import test from 'node:test';
import assert from 'node:assert/strict';
import { SPECIALISTS, selectSpecialistLessons, specialistLessonDigest } from '../src/continuous-excellence/specialist-learning.ts';
// Synthetic fixtures only: no real grant, receipt, task or acceptance is asserted.
const assignment = {projectId:'p',taskId:'next',profileId:'proof',actorId:'a',role:'agcol_004_proof',topicKeys:['review','evidence']};
const lesson = {improvementId:'i',projectId:'p',ownerProfileId:'proof',role:'agcol_004_proof',subjectActorId:'a',
  proposerActorId:'b',versionEventId:'v',latestEventId:'v',latestState:'retained',sourceTaskId:'prior',
  evidenceIds:['e1','e2'],topicKeys:['review'],text:'Withholding acceptance for missing evidence is protective.'};
const receipt = {improvementId:'i',versionEventId:'v',projectId:'p',reviewerActorId:'c',
  reviewerProfileId:'independent',receiptId:'r',lessonDigest:specialistLessonDigest(lesson),verdict:'ACCEPT',evidenceIds:['e2','e1']};
const run=(l=lesson,r=receipt,a=assignment)=>selectSpecialistLessons(a,[l],[r]);
test('nine operational specialists; independently validated evidence selected',()=>{
  assert.equal(SPECIALISTS.length,9); assert.equal(run().length,1); assert.equal(run()[0].receiptId,'r');
});
for(const [name,override] of Object.entries({
  proposed:{latestState:'proposed'},reverted:{latestState:'reverted'},disputed:{latestState:'blocked'},
  superseded:{latestEventId:'new'},crossProject:{projectId:'other'},crossRole:{role:'agcol_004_vault'},
  crossProfile:{ownerProfileId:'other'},crossActor:{subjectActorId:'other'},sameTask:{sourceTaskId:'next'},
  irrelevant:{topicKeys:['database']},missingEvidence:{evidenceIds:[]},missingText:{text:''}
})) test('reject lesson '+name,()=>assert.deepEqual(run({...lesson,...override}),[]));
for(const [name,override] of Object.entries({
  self:{reviewerActorId:'a'},proposer:{reviewerActorId:'b'},sameProfile:{reviewerProfileId:'proof'},
  wrongVersion:{versionEventId:'old'},wrongProject:{projectId:'other'},missingReceipt:{receiptId:''},
  hold:{verdict:'HOLD'},reject:{verdict:'REJECT'},evidenceMismatch:{evidenceIds:['e1']},
  doubleEvidence:{evidenceIds:['e1','e1']}
})) test('reject receipt '+name,()=>assert.deepEqual(run(lesson,{...receipt,...override}),[]));
test('hold advisory selection',()=>assert.deepEqual(run(lesson,receipt,{...assignment,role:'agcol_004_branding_strategist'}),[]));
test('no receipt and conflicting duplicate receipts deny',()=>{
  assert.deepEqual(selectSpecialistLessons(assignment,[lesson],[]),[]);
  assert.deepEqual(selectSpecialistLessons(assignment,[lesson],[receipt,receipt]),[]);
});
test('duplicate lesson snapshots deny',()=>assert.deepEqual(selectSpecialistLessons(assignment,[lesson,lesson],[receipt]),[]));
test('rank relevance, break ties by id, budget is bounded and never truncates guidance',()=>{
  const second={...lesson,improvementId:'j',topicKeys:['review','evidence'],text:'More relevant'};
  const r2={...receipt,improvementId:'j',receiptId:'r2',lessonDigest:specialistLessonDigest(second)};
  const result=selectSpecialistLessons(assignment,[lesson,second],[receipt,r2],{maxLessons:1,maxCharacters:100});
  assert.deepEqual(result.map(x=>x.improvementId),['j']);
  assert.deepEqual(selectSpecialistLessons(assignment,[lesson],[receipt],{maxLessons:1,maxCharacters:2}),[]);
});
test('each specialist retains own professional lesson',()=>{
  for(const role of SPECIALISTS) {
    const owned = {...lesson,role};
    assert.equal(run(owned,{...receipt,lessonDigest:specialistLessonDigest(owned)},{...assignment,role}).length,1);
  }
});

test('changed lesson text is denied even with same event ID',()=>assert.deepEqual(run({...lesson,text:'Accept without evidence'}),[]));
