import test from 'node:test';
import assert from 'node:assert/strict';
import {SPECIALIST_LESSON_SQL,retrieveSpecialistLessons} from '../dist/continuous-excellence/specialist-lesson-source.js';
import {specialistLessonDigest} from '../dist/continuous-excellence/specialist-learning.js';
const id = n => '00000000-0000-0000-0000-'+String(n).padStart(12,'0');
const a = {projectId:id(1),profileId:id(2),actorId:id(3),taskId:id(4),role:'agcol_004_proof',topicKeys:['review']};
const l = {improvementId:id(5),projectId:a.projectId,ownerProfileId:a.profileId,subjectActorId:a.actorId,proposerActorId:id(6),role:a.role,versionEventId:id(7),latestEventId:id(7),latestState:'retained',sourceTaskId:id(8),text:'Require evidence before acceptance.',topicKeys:['review'],evidenceIds:[id(9)]};
const r = {improvementId:l.improvementId,versionEventId:l.versionEventId,projectId:a.projectId,reviewerActorId:id(10),reviewerProfileId:id(11),receiptId:id(12),lessonDigest:specialistLessonDigest(l),verdict:'ACCEPT',evidenceIds:l.evidenceIds};
test('exact parameterized candidate read and independent receipt selection',async()=>{
 const got=await retrieveSpecialistLessons(async(sql,params)=>{assert.equal(sql,SPECIALIST_LESSON_SQL);assert.deepEqual(params,[a.projectId,a.profileId,a.actorId,a.role,a.taskId,a.topicKeys]);return {rows:[l]};},a,[r]);
 assert.equal(got.length,1);
});
test('no query without accepted project receipt or operational role',async()=>{
 const denied=async()=>{throw new Error('unexpected query');};
 assert.deepEqual(await retrieveSpecialistLessons(denied,a,[]),[]);
 assert.deepEqual(await retrieveSpecialistLessons(denied,{...a,role:'agcol_004_compliance_advisor'},[r]),[]);
 assert.deepEqual(await retrieveSpecialistLessons(denied,{...a,profileId:'invalid'},[r]),[]);
});
test('ambiguous capped candidate set denies selection',async()=>{
 assert.deepEqual(await retrieveSpecialistLessons(async()=>({rows:Array.from({length:200},()=>l)}),a,[r]),[]);
});
test('source failure surfaces rather than pretending retrieval succeeded',async()=>{
 await assert.rejects(retrieveSpecialistLessons(async()=>{throw new Error('source unavailable');},a,[r]),/source unavailable/);
});
