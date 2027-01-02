// #648 T3 private credential custodian entry point. One existing reserved login per run.
// Do not run from the author, signer, or issuer process. No credentials in CLI arguments.
// Requires separately verified #672 fixed secret-version consumption and audit controls.
import pg from 'pg'
import {readFileSync} from 'node:fs'
import {makeScramVerifier,credentialDeadline,credentialRoleIsolationSQL} from './foundry648-scram.mjs'
const roles={
  cm_wf643_issuer:['foundry648.issue_private(uuid,jsonb)','foundry648.proof_exchange(uuid,jsonb)'],
  cm_wf643_proof_signer:['foundry648.proof_exchange(uuid,jsonb)','foundry648.issue_private(uuid,jsonb)']
}
// Effective ACLs are checked before and after granting usage. Never infer isolation
// from a few known object grants; PUBLIC privileges become effective with schema usage.
async function verifyRoleIsolation(client,role,allowed,restored) {
  const {rows:[row]}=await client.query(credentialRoleIsolationSQL,[role,allowed,restored])
  if(!row?.ok)throw Error()
}
const role=process.argv[2]
let phase='input',client
try {
  if(process.argv.length!==3||!Object.hasOwn(roles,role))throw Error()
  const secret=process.env.FOUNDRY_ROLE_SECRET
  const version=process.env.FOUNDRY_ROLE_SECRET_VERSION
  const admin=process.env.FOUNDRY_CUSTODIAN_USER
  const password=process.env.FOUNDRY_CUSTODIAN_PASSWORD
  const ca=process.env.FOUNDRY_CUSTODIAN_CA
  delete process.env.FOUNDRY_ROLE_SECRET
  delete process.env.FOUNDRY_CUSTODIAN_PASSWORD
  if(!admin||!password||!ca||!/^[1-9][0-9]{0,18}$/.test(version??'')||
    Object.hasOwn(roles,admin)||process.env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw Error()
  const verifier=makeScramVerifier(secret)
  phase='connect'
  client=new pg.Client({host:'db.sbgfuanxiqepcoboxzcl.supabase.co',port:5432,database:'postgres',
    user:admin,password,ssl:{rejectUnauthorized:true,ca:readFileSync(ca,'utf8')},
    connectionTimeoutMillis:5000,statement_timeout:10000,application_name:'foundry648-private-custodian'})
  await client.connect()
  await client.query('begin')
  await client.query("set local search_path=pg_catalog")
  await client.query("select pg_advisory_xact_lock(hashtext('agcol004.forge_host_admission'))")
  phase='preflight'
  const {rows:[guard]}=await client.query(`
    select current_setting('server_version_num')::int/10000=17
      and session_user=$1 and to_regclass('foundry648.native_private_clearance') is not null
      and not exists(select from agcol004.forge_host_admission where revoked_at is null and expires_at>clock_timestamp()) as ok
  `,[admin])
  if(!guard?.ok)throw Error()
  const {rows:approvals}=await client.query(`
    select to_char(a.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') deadline from comind_pm.pm_work_items w
    join comind_pm.pm_authorizations a on a.work_item_id=w.id
    join comind.cm_foundry_authorization_request r on w.work_key='WF643-FORGE-'||r.task_id::text
    join comind.cm_task t on t.task_id=r.task_id and t.project_id=r.project_id
    join comind.cm_foundry_agent_profile p on p.profile_id=r.requesting_profile_id and p.actor_id=r.requesting_actor_id
    join comind.cm_foundry_capability cap on cap.capability_id=r.capability_id
    where t.title='WF643-NATIVE-001 / #555 checklist' and t.project_id='b5769bec-ad57-487a-afbc-2c473778c6ba'
      and t.status='todo' and r.status='pending' and r.expires_at is null and r.environment='isolated' and r.authority_level='C1'
      and r.target_kind='private_output' and cap.capability_code='agcol004.private.draft' and not cap.cost_bearing
      and p.profile_id='6bd538e5-0ff8-4a6a-b7d3-1c4d1472b61b' and p.role_code='agcol_004_forge'
      and r.target_ref=encode(sha256(convert_to(jsonb_build_array(t.task_id,t.title,t.description,p.profile_id,p.role_code,p.instruction_version)::text,'UTF8')),'hex')
      and w.status='blocked' and w.metadata @> '{"dispatch_authorized":false,"completion":"foundry_native_receipt","issue":555}'
      and a.scope='WF643-NATIVE-001' and a.authorization_type='approval' and a.decision='approved'
      and a.authorized_by_type='human' and a.authorized_by='Joseph Hogarth' and a.source_system='chatgpt'
      and length(btrim(a.source_ref))>0 and a.effective_at<=clock_timestamp()
      and a.expires_at>clock_timestamp()+interval '10 minutes' and a.expires_at<=a.effective_at+interval '24 hours'
      and a.conditions=jsonb_build_object('request',r.authorization_request_id,'task',t.task_id,'target',r.target_ref,
        'work_item',w.id,'completion','foundry_native_receipt','issue',555,'author','FORGE','reviewer','PROOF',
        'environment','isolated','authority','C1','external_usd',0,'local_only',true,'private_only',true,'returns',0)
      and not exists(select from comind_pm.pm_authorizations x where x.work_item_id=w.id and x.id<>a.id)
      and not exists(select from comind_pm.pm_lane_conversation_binding_events x where x.work_item_id=w.id)
      and not exists(select from comind.cm_foundry_authorization_decision d where d.authorization_request_id=r.authorization_request_id)
      and not exists(select from comind.cm_foundry_capability_grant g where g.scope->>'task_id'=t.task_id::text)
    for update of w,r
  `)
  if(approvals.length!==1)throw Error()
  const deadline=credentialDeadline(approvals[0].deadline)
  const [allowed,denied]=roles[role]
  const {rows:[meta]}=await client.query(`
   select rolcanlogin and not rolinherit and rolconnlimit=1
     and rolvaliduntil<=clock_timestamp()
     and not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
     and shobj_description(pr.oid,'pg_authid')='WF643-REAL-001 private Test identity reservation 20261231'
     and not exists(select from pg_auth_members where member=pr.oid or (roleid=pr.oid and
       (member<>'postgres'::regrole or inherit_option or set_option or not admin_option)))
     and not exists(select from pg_stat_activity where usename=$1)
     and not has_function_privilege(oid,$2,'execute')
     and not has_function_privilege(oid,$3,'execute')
     and not has_table_privilege(oid,'comind_pm.pm_authorizations','select,insert,update,delete')
     and not has_table_privilege(oid,'comind_pm.pm_work_items','select,insert,update,delete')
     and not has_table_privilege(oid,'agcol004.forge_host_admission','select,insert,update,delete')
     and not has_table_privilege(oid,'agcol004.private_output','select,insert,update,delete')
     and not has_table_privilege(oid,'agcol004.forge_review_receipt','select,insert,update,delete')
     and not has_table_privilege(oid,'comind.cm_foundry_authorization_request','select,insert,update,delete')
     and not has_table_privilege(oid,'comind.cm_foundry_authorization_decision','select,insert,update,delete')
     and not has_table_privilege(oid,'comind.cm_foundry_capability_grant','select,insert,update,delete') as ok
   from pg_roles pr where pr.rolname=$1
  `,[role,allowed,denied])
  if(!meta?.ok)throw Error()
  await verifyRoleIsolation(client,role,allowed,false)
  // Values are validated/generated locally. The SCRAM verifier is sensitive too;
  // trusted deployment must verify SQL/audit log redaction before invoking this entry point.
  phase='restore'
  await client.query("alter role "+role+" password '"+verifier+"' valid until '"+deadline+"'")
  await client.query("grant usage on schema foundry648 to "+role)
  await client.query("grant execute on function "+allowed+" to "+role)
  const {rows:[check]}=await client.query(`
    select rolvaliduntil=$2::timestamptz and rolcanlogin and
      has_schema_privilege(oid,'foundry648','usage') and has_function_privilege(oid,$3,'execute') and
      not has_function_privilege(oid,$4,'execute') as ok from pg_roles where rolname=$1
  `,[role,deadline,allowed,denied])
  if(!check?.ok)throw Error()
  await verifyRoleIsolation(client,role,allowed,true)
  phase='commit'
  await client.query('commit')
  // Independent TLS login and negative checks are separate from this administrative receipt.
  console.log(JSON.stringify({role,version,deadline,provisioned:true,authenticated:false}))
} catch {
  try{await client?.query('rollback')}catch{}
  console.error('Private custodian stopped at '+phase+'. Reconcile role metadata before any retry.')
  process.exitCode=1
} finally {await client?.end()}
