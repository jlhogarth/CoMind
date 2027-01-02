import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { runParallelCollaboration } from '../dist/parallel-agent-collaboration.js';

// Test policy by public role name only. Identity comes from a trusted Test read.
const routes = {
  "PROOF": [
    "RADAR",
    "FORGE",
    "VAULT",
    "SENTRY",
    "Console Usability Auditor"
  ],
  "RADAR": [],
  "ATLAS": [
    "RADAR",
    "Scout"
  ],
  "FORGE": [
    "ATLAS"
  ],
  "VAULT": [
    "ATLAS"
  ],
  "SYNAPSE": [
    "PROOF",
    "Security Hawk",
    "Compliance Advisor",
    "Insight Synthesizer"
  ],
  "SENTRY": [
    "ATLAS"
  ],
  "Security Hawk": [
    "SENTRY"
  ],
  "Compliance Advisor": [
    "VAULT"
  ],
  "Branding Strategist": [
    "Insight Synthesizer"
  ],
  "CoMind Facilitator": [
    "SYNAPSE",
    "Ticket Manager",
    "Branding Strategist"
  ],
  "Comms Agent": [
    "CoMind Facilitator"
  ],
  "Insight Synthesizer": [
    "RADAR",
    "PROOF"
  ],
  "Ticket Manager": [
    "PROOF",
    "Console Usability Auditor"
  ],
  "Admin Board Delegate": [
    "CoMind Facilitator",
    "Comms Agent"
  ],
  "Scout": [],
  "Console Usability Auditor": [
    "ATLAS"
  ]
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const requireScope = ok => { if (!ok) throw new Error('AGCOL-004 scope or provenance mismatch'); };
const digest = body => createHash('sha256').update(body).digest('hex');

export function plan(rows) {
  requireScope(rows.length === 17);
  for (const col of ['profile_id','task_id','participant_id','display_name']) {
    requireScope(new Set(rows.map(r=>r[col])).size === 17);
  }
  requireScope(new Set(rows.map(r=>r.brief.id)).size === 17);
  const byName = new Map(rows.map(r=>[r.display_name,r]));
  return Object.entries(routes).map(([name, parents])=>{
    const r = byName.get(name);
    requireScope(r && r.status === 'active' && r.project_id === rows[0].project_id &&
      r.deliberation_id === rows[0].deliberation_id && [r.profile_id,r.project_id,r.task_id,r.participant_id,r.deliberation_id].every(v=>uuid.test(v)) &&
      /^agent_[a-f0-9]{32}$/.test(r.brief.id) && r.brief.name === name &&
      r.brief.key === name.toLowerCase().replaceAll(' ','_') && isDeepStrictEqual(parents,r.brief.deps));
    return {key:r.brief.key, profileId:r.profile_id, taskId:r.task_id, projectId:r.project_id,
      capabilityCode:'agcol.004.test.draft.read',targetKind:'evidence_resource',
      targetRef:'agcol004:'+r.deliberation_id+':'+r.participant_id,
      predecessors:parents.map(p=>byName.get(p).brief.key),
      input:{synthetic:true,agent:r.brief.id,artifact:r.brief.artifact}};
  });
}

// Read-only audit of operator-relayed drafts. Never turn a draft into an execution receipt.
export function audit(rows, events, platformProject) {
  const tasks=plan(rows);
  requireScope(/^proj_[A-Za-z0-9]+$/.test(platformProject) && events.length===tasks.length);
  const byName=new Map(events.map(e=>[e.name,e]));
  requireScope(byName.size===17 && new Set(events.map(e=>e.id)).size===17);
  const urls=new Set();
  return tasks.map(t=>{
    const r=rows.find(v=>v.task_id===t.taskId), e=byName.get(r.display_name);
    requireScope(e && uuid.test(e.id) && typeof e.claim==='string' && e.claim.trim() && e.claim.length<=1100);
    const [url,...refs]=e.evidence_refs;
    const u=new URL(url);
    requireScope(/^\/agents\/sessions\/sess_[a-f0-9]{50}$/.test(u.pathname) &&
      url==='https://platform.openai.com'+u.pathname+'?project_id='+platformProject && !urls.has(url));
    urls.add(url);
    requireScope(isDeepStrictEqual(refs,['github:issue:643','operator-relay:private-test-draft',
      t.taskId,t.input.agent,...routes[e.name].map(n=>byName.get(n)?.id)]));
    return {key:t.key,event:e.id,sha256:digest(e.claim),parents:t.predecessors,session:url};
  });
}

// Host supplies the trusted canonical read, authority, fenced leases and receipt store.
// This adapter never contacts a model or accepts arbitrary URLs or agent instructions.
export function draftAdapter(readSnapshot, platformProject) {
  return async request=>{
    const {rows,events}=await readSnapshot();
    const outputs=audit(rows,events,platformProject), tasks=plan(rows);
    const t=tasks.find(x=>x.targetRef===request.targetRef);
    requireScope(t && request.action==='read' && request.authorityLevel==='C1' &&
      request.capabilityCode===t.capabilityCode && request.targetKind===t.targetKind &&
      uuid.test(request.executionContextId) && uuid.test(request.adapterOperationId));
    const ref=k=>{const e=outputs.find(v=>v.key===k);return 'agcol004:'+e.event+':'+e.sha256;};
    requireScope(isDeepStrictEqual(request.input,{...t.input,predecessor_evidence:t.predecessors.map(ref)}));
    return {status:'succeeded',resultRef:ref(t.key),summary:'Verified one private Test draft and its predecessor references.'};
  };
}

export async function verifyDrafts(host,rows,runKey) {
  return runParallelCollaboration(host,plan(rows),runKey,4);
}
