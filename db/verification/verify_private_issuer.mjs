import {Buffer} from 'node:buffer'
// Synthetic database, identity and PM fixtures. No network dispatch or signing.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import postgres from 'npm:postgres@3.4.7'
const [host,broker]=Deno.args
assert.match(host,/^\/tmp\/issuer648\.[a-zA-Z0-9]+$/)
const forge=broker+'/continuity/forge'
// The test cluster uses a disposable key. Keep the pinned verifier untouched in the checkout.
const keys=await crypto.subtle.generateKey('Ed25519',true,['verify','sign'])
const pub=Buffer.from(await crypto.subtle.exportKey('spki',keys.publicKey)).toString('base64')
const sign=async data=>{
 const message=Buffer.from(JSON.stringify(data))
 const signature=await crypto.subtle.sign('Ed25519',keys.privateKey,message)
 return {message:message.toString('base64'),signature:Buffer.from(signature).toString('base64')}
}
const verifier=await Deno.readTextFile(forge+'/proof_ballot.ts')
assert.match(verifier,/const spki = "[^"]+";/)
await Deno.writeTextFile(host+'/proof_ballot.ts',verifier.replace(/const spki = "[^"]+";/,'const spki = "'+pub+'";'))
await Deno.copyFile(forge+'/handler.ts',host+'/handler.ts')
const {handle}=await import('file://'+host+'/handler.ts')
const clients=[]
function connection(username,database='issuer648_test') {
  const sql=postgres({host,port:5432,database,username,max:1,prepare:false,ssl:false,onnotice:()=>{}})
  clients.push(sql)
  return sql
}
const db=connection('postgres'), issuer=connection('fixture_issuer'), other=connection('fixture_other')
const exec=async path=>db.unsafe(await Deno.readTextFile(path))
const sha=b=>createHash('sha256').update(b).digest('hex')
try {
 const bootstrap=connection('postgres','postgres')
 const [local]=await bootstrap`select inet_server_addr() is null as local,current_setting('server_version') as version`
 assert.ok(local.local && local.version.startsWith('17.'))
 console.log('Isolated PostgreSQL',local.version)
 await bootstrap`create database issuer648_test`
 await exec('issuer648_fixture.sql')
 await exec(broker+'/work-private.sql')
 for(const name of ['admission','review-admission','ballot','fresh-admission','fresh-admission'])await exec(forge+'/'+name+'.sql')
 // Use an independent, short synthetic horizon so the regression remains runnable.
 const enrollment=await Deno.readTextFile('../operations/foundry648_enroll_logins.sql')
 const cutoff=new Date(Date.now()+3600000).toISOString()
 for(let i=0;i<2;i++) await db.unsafe(enrollment.replace('2027-01-01 02:50:00+00',cutoff))
 const roles=await db`select rolname from pg_roles where rolname in ('cm_wf643_issuer','cm_wf643_proof_signer')
     and rolcanlogin and not rolinherit and rolconnlimit=1`
 assert.equal(roles.length,2)
 for (const row of roles){
   const c=connection(row.rolname)
   assert.equal((await c`select session_user as role`)[0].role,row.rolname)
   await assert.rejects(c`select * from comind_pm.pm_authorizations`,/permission denied/)
 }
 console.log('PASS separate reserved role sessions with no PM access (local socket trust only)')
 for(let i=0;i<2;i++)await exec('../migrations/20261231_648_private_issuer.sql')
 for(let i=0;i<2;i++)await exec(forge+'/private-grant.sql')
 for(let i=0;i<2;i++)await exec('../operations/foundry648_native_clearance.sql')
 await db.unsafe(`create table agcol004.inbox(source_event uuid,digest text,recipient_task uuid,delivered_at timestamptz);
 create table agcol004.delivery_scope(source_event uuid,digest text,recipient_task uuid,recipient_profile uuid);
 create table agcol004.operator_branch(source_event uuid,disposition text);
 create table comind.cm_foundry_deliberation_event(deliberation_event_id uuid,claim text,evidence_refs jsonb);
 grant usage on schema foundry648 to fixture_issuer,fixture_other;
 grant execute on function foundry648.proof_exchange(uuid,jsonb) to fixture_other;
 grant execute on function foundry648.issue_private(uuid,jsonb) to fixture_issuer;`)
 const [row]=await db`select task_id,authorization_request_id,target_ref from comind.cm_foundry_authorization_request`
 const task=row.task_id, binding=crypto.randomUUID(),origin=crypto.randomUUID()
 const [{id:work}]=await db`insert into comind_pm.pm_work_items(work_key,status) values(${'WF643-FORGE-'+task},'blocked') returning id`
 await db`insert into comind_pm.pm_lane_conversation_binding_events(id,work_item_id,event_type,external_conversation_id,metadata)
  values(${binding},${work},'bound',${origin},'{"dispatch_authorized":false}')`
 const scope={request:row.authorization_request_id,task,target:row.target_ref,binding,origin,author:'FORGE',reviewer:'PROOF',environment:'isolated',authority:'C1',external_usd:0,local_only:true,private_only:true,returns:1}
 const [{id:approval}]=await db`insert into comind_pm.pm_authorizations(work_item_id,authorization_type,decision,scope,authorized_by,authorized_by_type,source_system,source_ref,conditions,expires_at)
 values(${work},'approval','approved','WF643-REAL-001','Joseph Hogarth','human','chatgpt','synthetic-approval',${db.json(scope)},now()+interval '1 hour') returning id`
 const msg=JSON.stringify({task})
 const envelope=await sign({task}),sig=Buffer.from(envelope.signature,'base64')
 const packet={signer_login:'fixture_other',founder:'Joseph Hogarth',approval,binding,dispatch_authorized:true,issuer_actor:'c4e472cc-fab7-41c9-9a61-7b9ff84d473b',external_usd:0,return_verified:true,broker_verified:true,qualification_verified:true,reviewed:true,return_key:'fixture',author_run:'100',review_run:'101',head:'a'.repeat(40),revision:'b'.repeat(40),qualification_sha256:sha(msg),signature_sha256:sha(sig)}
 const clearance=crypto.randomUUID()
 const issue=(sql=issuer,q=envelope)=>sql`select foundry648.issue_private(${clearance},${sql.json(q)}) as gid`
 await assert.rejects(issue(other),/permission denied/)
 await assert.rejects(issue(db),/independent service/)
 await assert.rejects(issue(),/no rows/)
 await db`insert into comind_pm.pm_authorizations(id,work_item_id,authorization_type,decision,scope,authorized_by,authorized_by_type,source_system,source_ref,conditions,expires_at)
 values(${clearance},${work},'clearance','granted','WF643-REAL-001','fixture_issuer','system','supabase','synthetic-clearance',${db.json(packet)},now()+interval '45 minutes')`
 await assert.rejects(issue(),/no rows/)
 await db`update comind_pm.pm_work_items set status='ready',metadata='{"dispatch_authorized":true}'`
 await assert.rejects(issue(issuer,{...envelope,signature:btoa('x'.repeat(64))}),/unbound/)
 for(const change of [{founder:'different'},{external_usd:1},{return_verified:false},{review_run:'100'},{binding:crypto.randomUUID()}]){
   await db`update comind_pm.pm_authorizations set conditions=${db.json({...packet,...change})} where id=${clearance}`
   await assert.rejects(issue(),/no rows|unbound/)
 }
 await db`update comind_pm.pm_authorizations set conditions=${db.json(packet)} where id=${clearance}`
 await db`update comind_pm.pm_authorizations set expires_at=now()+interval '25 hours' where id=${approval}`
 await assert.rejects(issue(),/no rows/)
 await db`update comind_pm.pm_authorizations set expires_at=now()+interval '1 hour' where id=${approval}`
 await db`update comind.cm_task set status='blocked'`
 await assert.rejects(issue(),/fresh independent/)
 assert.equal((await db`select * from comind.cm_foundry_authorization_decision`).length,0)
 await db`update comind.cm_task set status='todo'`
 const [a,b]=await Promise.all([issue(),issue(connection('fixture_issuer'))])
 assert.equal(a[0].gid,b[0].gid)
 for(const name of ['comind.cm_foundry_authorization_decision','comind.cm_foundry_capability_grant','agcol004.forge_host_admission'])
   assert.equal((await db.unsafe('select 1 from '+name)).length,1)
 console.log('PASS login separation, missing/blocked approval, envelope, spend, return, run and binding mismatch, atomic rollback, concurrent retry')
 const call=async (action,extra={},lane='forge',revision=packet.revision)=>{
   const data=JSON.stringify({action,task,...extra})
   const request=new Request('https://localhost/',{method:'POST',headers:{'content-type':'application/json','content-length':String(data.length)},body:data})
   const response=await handle(request,db,async()=>({lane,runId:lane==='forge'?'100':'101',sha:revision}),true)
   return {status:response.status,...await response.json()}
 }
 assert.equal((await call('status')).admitted,true)
 assert.equal((await call('status',{},'forge',packet.head)).admitted,false)
 assert.equal((await call('status',{task:crypto.randomUUID()})).status,403)
 await db`update comind_pm.pm_work_items set status='blocked'`
 assert.equal((await call('interrupt')).status,403)
 await db`update comind_pm.pm_work_items set status='ready'`
 // A concurrent PM pause holds the row lock until the write has begun.
 const controller=connection('postgres')
 let pending
 await controller.begin(async tx=>{
   await tx`update comind_pm.pm_work_items set status='blocked'`
   pending=call('interrupt')
   let waiting=false
   for(let i=0;i<80 && !waiting;i++){
     const [row]=await tx`select exists(select from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and pid<>pg_backend_pid()) as wait`
     waiting=row.wait
     if(!waiting)await new Promise(resolve=>setTimeout(resolve,15))
   }
   assert.ok(waiting)
 })
 assert.equal((await pending).status,409)
 assert.equal((await db`select attempt_count from comind.cm_foundry_work_lease`)[0].attempt_count,0)
 await db`update comind_pm.pm_work_items set status='ready'`
 await db`alter role agcol004_6bd538e50ff84a6ab7d31c4d1472b61b login`
 const direct=connection('agcol004_6bd538e50ff84a6ab7d31c4d1472b61b')
 await assert.rejects(direct`select agcol004.work_private(${task}::uuid)`,/private broker required/)
 console.log('PASS PM pause racing claim and direct role denial')
 const exchange=(sql,value=null)=>sql`select foundry648.proof_exchange(${clearance},${value===null?null:sql.json(value)}) as result`
 await assert.rejects(exchange(issuer),/permission denied/)
 await assert.rejects(exchange(other),/no rows/)
 const one=await call('interrupt')
 assert.equal(one.epoch,1)
 assert.equal((await call('recover')).wait,true)
 await db`update comind.cm_foundry_work_lease set lease_expires_at=clock_timestamp()-interval '1 second'`
 const two=await call('recover')
 assert.equal(two.epoch,2)
 assert.equal((await call('recover')).token,two.token)
 const draft='Synthetic test checklist only. Check the original binding and privately reconcile the exact digest.'
 assert.equal((await call('submit',{epoch:1,token:one.token,draft})).status,400)
 assert.equal((await call('submit',{epoch:2,token:two.token,draft})).digest,sha(draft))
 assert.equal((await call('submit',{epoch:2,token:two.token,draft})).status,409)
 assert.equal((await call('status')).digest,sha(draft))
 assert.equal((await call('inspect',{},'proof')).digest,sha(draft))
 assert.equal((await call('review',{digest:sha(draft),verdict:'ACCEPT',findings:{}},'proof')).status,409)
 assert.equal((await db`select 1 from agcol004.forge_review_receipt`).length,0)
 assert.equal((await db`select 1 from agcol004.private_output`).length,1)
 assert.equal((await db`select 1 from comind.cm_foundry_capability_grant where revoked_at is null`).length,0)
 const item=await call('inspect',{},'proof')
 const findings=Object.fromEntries(['authority','evidence','action','status'].map(k=>[k,{status:'PASS',reason:'synthetic finding'}]))
 const payload={task,author:'100',reviewer:'101',revision:packet.revision,digest:item.digest,
   qualification:sha(msg),source:sha(JSON.stringify({brief:item.brief,evidence:item.evidence})),first:findings,final:findings}
 const ballot=await sign(payload)
 assert.equal((await call('ballot',{ballot})).status,400)
 assert.equal((await call('ballot',{ballot:await sign({...payload,digest:'0'.repeat(64)})},'proof')).status,409)
 assert.equal((await exchange(other))[0].result.digest,item.digest)
 await assert.rejects(exchange(other,await sign({...payload,reviewer:'200'})),/scope mismatch/)
 if(Deno.env.get('TEST_BALLOT_ROUTE')==='host'){
   assert.equal((await call('ballot',{ballot},'proof')).replay,false)
 } else {
   assert.equal((await exchange(other,ballot))[0].result.staged,true)
   assert.equal((await exchange(other,ballot))[0].result.staged,true)
   await assert.rejects(exchange(other,await sign({...payload,source:'0'.repeat(64)})),/conflict/)
 }
 console.log('PASS private signer exchange and issuer separation')
 assert.equal((await call('ballot',{ballot},'proof')).replay,true)
 const review={digest:item.digest,findings,verdict:'ACCEPT'}
 assert.equal((await call('review',{...review,verdict:'HOLD'},'proof')).status,400)
 assert.equal((await call('review',review,'proof')).recorded,true)
 assert.equal((await call('review',review,'proof')).recorded,true)
 assert.equal((await call('inspect',{},'proof')).verdict,'ACCEPT')
 assert.equal((await db`select 1 from agcol004.forge_review_receipt`).length,1)
 const check=(await Deno.readTextFile(forge+'/../verify-native-completion.sql')).replaceAll(":'task_id'","'"+task+"'").replaceAll(":'request_id'","'"+row.authorization_request_id+"'")
 assert.equal((await db.unsafe(check))[0].disposition,'NATIVE_RECEIPT_CHAIN_MATCHED')
 console.log('PASS isolated signed ballot, wrong digest and wrong verdict denial, one receipt under replay, native readback')
 await assert.rejects(issue())
 await db`insert into comind_pm.pm_authorizations(work_item_id,authorization_type,decision,scope,authorized_by) values(${work},'revocation','revoked','WF643-REAL-001','synthetic')`
 assert.equal((await call('inspect',{},'proof')).status,403)
 console.log('PASS wrong revision/task, pause, interrupt, reclaim, replay, stale epoch, single digest, grant close, unsigned review denial, revocation')
} finally {await Promise.all(clients.map(c=>c.end({timeout:1})))}
