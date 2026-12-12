import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { audit, draftAdapter, plan, verifyDrafts } from '../scripts/agcol-004.mjs';
const graph=[
 [
  "PROOF",
  "evidence verdict",
  [
   "RADAR",
   "FORGE",
   "VAULT",
   "SENTRY",
   "Console Usability Auditor"
  ]
 ],
 [
  "RADAR",
  "readiness assessment",
  []
 ],
 [
  "ATLAS",
  "interface design",
  [
   "RADAR",
   "Scout"
  ]
 ],
 [
  "FORGE",
  "implementation checklist",
  [
   "ATLAS"
  ]
 ],
 [
  "VAULT",
  "recovery protocol",
  [
   "ATLAS"
  ]
 ],
 [
  "SYNAPSE",
  "dissent register",
  [
   "PROOF",
   "Security Hawk",
   "Compliance Advisor",
   "Insight Synthesizer"
  ]
 ],
 [
  "SENTRY",
  "control tests",
  [
   "ATLAS"
  ]
 ],
 [
  "Security Hawk",
  "risk brief",
  [
   "SENTRY"
  ]
 ],
 [
  "Compliance Advisor",
  "compliance checklist",
  [
   "VAULT"
  ]
 ],
 [
  "Branding Strategist",
  "positioning statement",
  [
   "Insight Synthesizer"
  ]
 ],
 [
  "CoMind Facilitator",
  "decision agenda",
  [
   "SYNAPSE",
   "Ticket Manager",
   "Branding Strategist"
  ]
 ],
 [
  "Comms Agent",
  "operator notice draft",
  [
   "CoMind Facilitator"
  ]
 ],
 [
  "Insight Synthesizer",
  "metrics brief",
  [
   "RADAR",
   "PROOF"
  ]
 ],
 [
  "Ticket Manager",
  "acceptance ticket",
  [
   "PROOF",
   "Console Usability Auditor"
  ]
 ],
 [
  "Admin Board Delegate",
  "unsigned minutes",
  [
   "CoMind Facilitator",
   "Comms Agent"
  ]
 ],
 [
  "Scout",
  "research experiment",
  []
 ],
 [
  "Console Usability Auditor",
  "mobile test script",
  [
   "ATLAS"
  ]
 ]
];
const project_id=randomUUID(),deliberation_id=randomUUID();
const rows=graph.map(([name,artifact,deps])=>({
  project_id,deliberation_id,display_name:name,status:'active',profile_id:randomUUID(),
  participant_id:randomUUID(),task_id:randomUUID(),
  brief:{name,artifact,deps,key:name.toLowerCase().replaceAll(' ','_'),id:'agent_'+randomUUID().replaceAll('-','')}
}));
const events=rows.map(r=>({id:randomUUID(),name:r.display_name,claim:'Synthetic '+r.brief.artifact,
  evidence_refs:['https://platform.openai.com/agents/sessions/sess_'+randomUUID().replaceAll('-','')+'0'.repeat(18)+'?project_id=proj_fixture',
    'github:issue:643','operator-relay:private-test-draft',r.task_id,r.brief.id]}));
for(const e of events) e.evidence_refs.push(...rows.find(x=>x.display_name===e.name).brief.deps.map(p=>events.find(v=>v.name===p).id));
const adapter=draftAdapter(async()=>({rows,events}),'proj_fixture');
test('isolated 17-role collaboration, no second read after receipt recovery',async()=>{
  let calls=0;
  const saved=new Map();
  const host={
    prepareRun:async()=> 'synthetic-manifest',
    loadCompleted:async(_,t)=>saved.get(t.key)??null,
    claim:async t=>({taskId:t.taskId,leaseToken:randomUUID(),fencingEpoch:1}),
    finish:async()=>true,renew:async()=>true,authorize:async()=>randomUUID(),
    observe:async e=>{if(e.receipt)saved.set(e.key,e.receipt);},
    verifyEvidence:async(_,r)=>r.resultRef,
    foundry:{execute:async req=>{
      calls++;
      const executionContextId=randomUUID(), adapterOperationId=randomUUID();
      const response=await adapter({...req,action:'read',executionContextId,adapterOperationId});
      return {executionContextId,adapterOperationId,terminalStatus:response.status,resultRef:response.resultRef,
        executionOutcomeId:randomUUID(),adapterOperationResultId:randomUUID()};
    }}
  };
  for(let i=0;i<2;i++){
    const run=await verifyDrafts(host,rows,'test643');
    assert.equal(run.status,'completed',JSON.stringify(run.blockers));
    assert.equal(run.receipts.length,17);
    assert.equal(calls,17);
  }
  const signal=AbortSignal.abort();
  saved.clear();
  assert.equal((await verifyDrafts({...host,signal},rows,'test643stop')).status,'blocked');
  assert.equal(calls,17);
});
test('all 272 directed routes, including 244 outside this graph',async()=>{
  let allowed=0,denied=0;
  const tasks=plan(rows), outputs=audit(rows,events,'proj_fixture');
  for(const t of tasks)for(const from of tasks){
    if(t===from)continue;
    const parents=Array.from(new Set([...t.predecessors,from.key]));
    const req={...t,action:'read',authorityLevel:'C1',executionContextId:randomUUID(),adapterOperationId:randomUUID(),
      input:{...t.input,predecessor_evidence:parents.map(k=>{
        const o=outputs.find(x=>x.key===k);return 'agcol004:'+o.event+':'+o.sha256;
      })}};
    if(t.predecessors.includes(from.key)){assert.equal((await adapter(req)).status,'succeeded');allowed++;}
    else{await assert.rejects(adapter(req),/scope/);denied++;}
  }
  assert.deepEqual([allowed,denied],[28,244]);
});
test('reject incomplete, stale, duplicate, altered lineage and wrong project',()=>{
  assert.throws(()=>plan(rows.slice(1)));
  assert.throws(()=>plan(rows.map((r,i)=>i?r:{...r,status:'suspended'})));
  assert.throws(()=>audit(rows,[events[1],...events.slice(1)],'proj_fixture'));
  assert.throws(()=>audit(rows,events,'proj_other'));
  const broken=structuredClone(events);
  broken[0].evidence_refs.pop();
  assert.throws(()=>audit(rows,broken,'proj_fixture'));
});
