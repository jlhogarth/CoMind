import {Buffer} from 'node:buffer'
// Synthetic database, identities, disposable signing key and SCRAM credentials. No network dispatch.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import postgres from 'npm:postgres@3.4.7'
import {makeScramVerifier,credentialDeadline,credentialRoleIsolationSQL} from '../../server/scripts/foundry648-scram.mjs'
const [host,broker]=Deno.args
assert.match(host,/^\/tmp\/issuer648\.[a-zA-Z0-9]+$/)
const forge=broker+'/continuity/forge'
// The test cluster uses a disposable key. Keep the pinned verifier untouched in the checkout.
const keys=await crypto.subtle.generateKey('Ed25519',true,['verify','sign'])
const sign=async data=>{
 const message=Buffer.from(JSON.stringify(data))
 const signature=await crypto.subtle.sign('Ed25519',keys.privateKey,message)
 return {message:message.toString('base64'),signature:Buffer.from(signature).toString('base64')}
}
const clients=[]
function connection(username,database='issuer648_test',password) {
  const sql=postgres({host,port:5432,database,username,password,max:1,prepare:false,ssl:false,onnotice:()=>{}})
  clients.push(sql)
  return sql
}
const issuerSecret=crypto.randomUUID()+crypto.randomUUID(),signerSecret=crypto.randomUUID()+crypto.randomUUID()
const db=connection('postgres'), issuer=connection('cm_wf643_issuer','issuer648_test',issuerSecret), other=connection('cm_wf643_proof_signer','issuer648_test',signerSecret)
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
 // The native harness uses SCRAM on local non-admin sessions. No password is logged.
 for(const [role,secret] of [['cm_wf643_issuer',issuerSecret],['cm_wf643_proof_signer',signerSecret]]){
   const before=connection(role,'issuer648_test',secret)
   await assert.rejects(before`select session_user`,/password authentication failed/)
   await before.end();clients.splice(clients.indexOf(before),1)
   await db.unsafe("alter role "+role+" password '"+makeScramVerifier(secret)+"'")
   const wrong=connection(role,'issuer648_test',secret+'wrong')
   await assert.rejects(wrong`select session_user`,/password authentication failed/)
   await wrong.end();clients.splice(clients.indexOf(wrong),1)
   const c=connection(role,'issuer648_test',secret)
   assert.equal((await c`select session_user as role`)[0].role,role)
   await assert.rejects(c`select * from comind_pm.pm_authorizations`,/permission denied/)
   await c.end();clients.splice(clients.indexOf(c),1)
 }
 console.log('PASS separate synthetic SCRAM credentials, wrong password rejection and no PM access')
 for(let i=0;i<2;i++)await exec('../migrations/20261231_648_private_issuer.sql')
 for(let i=0;i<2;i++)await exec(forge+'/private-grant.sql')
 for(let i=0;i<2;i++)await exec('../operations/foundry648_native_clearance.sql')
 const rolePairs=[['cm_wf643_issuer','foundry648.issue_private(uuid,jsonb)'],['cm_wf643_proof_signer','foundry648.proof_exchange(uuid,jsonb)']]
 for(const [role,allowed] of rolePairs)assert.equal((await db.unsafe(credentialRoleIsolationSQL,[role,allowed,false]))[0].ok,true)
 await db.unsafe(`create table agcol004.inbox(source_event uuid,digest text,recipient_task uuid,delivered_at timestamptz);
 create table agcol004.delivery_scope(source_event uuid,digest text,recipient_task uuid,recipient_profile uuid);
 create table agcol004.operator_branch(source_event uuid,disposition text);
 create table comind.cm_foundry_deliberation_event(deliberation_event_id uuid,claim text,evidence_refs jsonb);
 grant usage on schema foundry648 to cm_wf643_issuer,cm_wf643_proof_signer;
 grant execute on function foundry648.proof_exchange(uuid,jsonb) to cm_wf643_proof_signer;
 grant execute on function foundry648.issue_private(uuid,jsonb) to cm_wf643_issuer;`)
 for(const [role,allowed] of rolePairs)assert.equal((await db.unsafe(credentialRoleIsolationSQL,[role,allowed,true]))[0].ok,true)
 // A PUBLIC executable in the newly accessible schema must abort provisioning.
 await db.unsafe('create function foundry648.synthetic_acl_leak() returns integer language sql as $$ select 1 $$; grant execute on function foundry648.synthetic_acl_leak() to public')
 for(const [role,allowed] of rolePairs)assert.equal((await db.unsafe(credentialRoleIsolationSQL,[role,allowed,true]))[0].ok,false)
 await db.unsafe('drop function foundry648.synthetic_acl_leak()')
 // A user-created name starting with pg but not the reserved pg_ prefix must not be skipped.
 await db.unsafe('create schema pgx_custom; grant usage on schema pgx_custom to cm_wf643_issuer')
 assert.equal((await db.unsafe(credentialRoleIsolationSQL, [...rolePairs[0],true]))[0].ok,false)
 await db.unsafe('drop schema pgx_custom')

 console.log('PASS exact effective role ACL before/after restoration and PUBLIC function leak denial')
 // Create the held predecessor fixture, then use the real staging operation.
 const [historical]=await db`select task_id,project_id from comind.cm_task where title like 'WF643-REAL-001%'`
 await db`insert into comind_pm.pm_work_items(work_key,project_id,title,status,metadata)
 values(${'WF643-FORGE-'+historical.task_id},${historical.project_id},'Synthetic historical work','blocked','{"dispatch_authorized":false}')`
 for(let i=0;i<2;i++)await exec('../operations/foundry648_stage_native_request.sql')
 const [row]=await db`select r.task_id,r.authorization_request_id,r.target_ref from comind.cm_foundry_authorization_request r
 join comind.cm_task t using(task_id) where t.title='WF643-NATIVE-001 / #555 checklist'`
 assert.notEqual(row.task_id,historical.task_id)
 assert.equal((await db`select 1 from comind.cm_task where title like 'WF643-NATIVE-001%'`).length,1)
 const task=row.task_id
 const [{id:work}]=await db`select id from comind_pm.pm_work_items where work_key=${'WF643-FORGE-'+task}`
 const scope={request:row.authorization_request_id,task,target:row.target_ref,work_item:work,completion:'foundry_native_receipt',issue:555,
   author:'FORGE',reviewer:'PROOF',environment:'isolated',authority:'C1',external_usd:0,local_only:true,private_only:true,returns:0}
 const [{id:approval,digest:registration,deadline}]=await db`insert into comind_pm.pm_authorizations(work_item_id,authorization_type,decision,scope,authorized_by,authorized_by_type,source_system,source_ref,conditions,expires_at)
 values(${work},'approval','approved','WF643-NATIVE-001','Joseph Hogarth','human','chatgpt','synthetic-approval',${db.json(scope)},date_trunc('second',now())+interval '50 minutes 0.123456 seconds')
 returning id,encode(sha256(convert_to(conditions::text,'UTF8')),'hex') digest,
 to_char(expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') deadline`
 // Reproduce and prevent the millisecond truncation that would shorten the role lifetime.
 assert.match(deadline,/\.123456Z$/)
 assert.notEqual(new Date(deadline).toISOString(),deadline)
 assert.throws(()=>credentialDeadline(deadline+"'"),/invalid approval deadline/)
 for(const role of ['cm_wf643_issuer','cm_wf643_proof_signer']){
   await db.unsafe("alter role "+role+" valid until '"+credentialDeadline(deadline)+"'")
   const [{exact}]=await db`select rolvaliduntil=(select expires_at from comind_pm.pm_authorizations where id=${approval}) exact from pg_roles where rolname=${role}`
   assert.equal(exact,true)
 }
 console.log('PASS exact microsecond approval deadline retained for both role reservations')
 const msg=JSON.stringify({task}),envelope=await sign({task})
 const packet={signer_login:'cm_wf643_proof_signer',founder:'Joseph Hogarth',approval,work_item:work,dispatch_authorized:true,
   issuer_actor:'c4e472cc-fab7-41c9-9a61-7b9ff84d473b',external_usd:0,native_route_verified:true,broker_verified:true,
   qualification_verified:true,reviewed:true,completion:'foundry_native_receipt',issue:555,registration_sha256:registration,
   author_run:'100',review_run:'101',head:'a'.repeat(40),revision:'b'.repeat(40),qualification_sha256:sha(msg),
   signature_sha256:sha(Buffer.from(envelope.signature,'base64'))}
 const clearance=crypto.randomUUID()
 const issue=(sql=issuer,q=envelope)=>sql`select foundry648.issue_private(${clearance},${sql.json(q)}) as gid`
 const count=async(sql=db)=>Number((await sql`select count(*) n from foundry648.native_private_clearance`)[0].n)
 const insertClearance=(tx,p)=>tx`insert into comind_pm.pm_authorizations(id,work_item_id,authorization_type,decision,scope,authorized_by,authorized_by_type,source_system,source_ref,conditions,expires_at)
 values(${clearance},${work},'clearance','granted','WF643-NATIVE-001','cm_wf643_issuer','system','supabase','synthetic-clearance',${tx.json(p)},now()+interval '40 minutes')`
 await assert.rejects(issue(other),/permission denied/)
 await assert.rejects(issue(db),/independent service/)
 await assert.rejects(issuer`select * from comind_pm.pm_authorizations`,/permission denied/)
 await assert.rejects(issue(),/no rows/)
 await db`update comind_pm.pm_work_items set status='ready',metadata='{"dispatch_authorized":true}'`
 // Test bad packets in rolled-back transactions; the real approval is never edited.
 const rollback=Error('fixture rollback')
 for(const change of [{external_usd:1},{registration_sha256:'0'.repeat(64)},{native_route_verified:false},{return_key:'old'},
   {signer_login:'cm_wf643_issuer'},{work_item:crypto.randomUUID()},{completion:'chat_return'}]){
   await assert.rejects(db.begin(async tx=>{await insertClearance(tx,{...packet,...change});assert.equal(await count(tx),0);throw rollback}),e=>e===rollback)
 }
 await insertClearance(db,packet)
 assert.equal(await count(),1)
 await assert.rejects(db`update comind_pm.pm_authorizations set conditions='{}' where id=${approval}`,/append-only/)
 await assert.rejects(db`delete from comind_pm.pm_authorizations where id=${clearance}`,/append-only/)
 await db`update comind_pm.pm_work_items set status='blocked'`
 await assert.rejects(issue(),/no rows/)
 await db`update comind_pm.pm_work_items set status='ready'`
 await db`alter role cm_wf643_proof_signer valid until '2000-01-01'`
 assert.equal(await count(),0)
 await assert.rejects(issue(),/no rows/)
 await db.unsafe("alter role cm_wf643_proof_signer valid until "+ "'"+cutoff+"'")
 await assert.rejects(issue(issuer,{...envelope,signature:btoa('x'.repeat(64))}),/unbound/)
 await assert.rejects(db.begin(async tx=>{
   await tx`insert into comind_pm.pm_lane_conversation_binding_events(work_item_id,event_type,external_conversation_id) values(${work},'bound','synthetic-old-origin')`
   assert.equal(await count(tx),0);throw rollback
 }),e=>e===rollback)
 await assert.rejects(db.begin(async tx=>{
   await tx`update comind.cm_task set title='WF643-REAL-001 / old' where task_id=${task}`
   assert.equal(await count(tx),0);throw rollback
 }),e=>e===rollback)
 assert.equal((await db`select * from comind.cm_foundry_authorization_decision`).length,0)
 assert.equal((await db`select status from comind.cm_foundry_authorization_request where task_id=${historical.task_id}`)[0].status,'pending')
 const a=await issue(),b=await issue()
 assert.equal(a[0].gid,b[0].gid)
 for(const name of ['comind.cm_foundry_authorization_decision','comind.cm_foundry_capability_grant','agcol004.forge_host_admission'])
   assert.equal((await db.unsafe('select 1 from '+name)).length,1)
 const [admitted]=await db`select request_id,task_id from foundry648.current_private_admission`
 assert.equal(admitted.request_id,row.authorization_request_id);assert.equal(admitted.task_id,task)
 console.log('PASS: independent native-only issuance, held/expired/wrong scope, old origin exclusion, append-only history, signer separation, signature mismatch, exactly-one replay and independent admission readback')
 await db`insert into comind_pm.pm_authorizations(work_item_id,authorization_type,decision,scope,authorized_by) values(${work},'revocation','revoked','WF643-NATIVE-001','synthetic')`
 assert.equal((await db`select * from foundry648.current_private_admission`).length,0)
 await assert.rejects(issue(),/no rows/)
 await assert.rejects(exec('../operations/foundry648_stage_native_request.sql'),/idle native Test boundary required|native request collision/)
 console.log('PASS: append-only revocation blocks admission and replay; historical request preserved; no live task or inference executed')
} finally {await Promise.all(clients.map(c=>c.end({timeout:1})))}
