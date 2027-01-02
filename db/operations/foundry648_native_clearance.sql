-- #648 T3 candidate, isolated Test only, no data or role provisioning.
-- Run only after exact-head review, idle broker and isolated rehearsal.
-- The old return scope is preserved verbatim; union is disjoint by exact title and scope.
begin;
set local search_path=pg_catalog;
lock table agcol004.forge_host_admission in access exclusive mode;
do $$
begin
 if to_regclass('foundry648.private_clearance') is null
   or to_regclass('foundry648.current_private_admission') is null
   or to_regprocedure('foundry648.issue_private(uuid,jsonb)') is null
   or exists(select from agcol004.forge_host_admission where revoked_at is null and expires_at>clock_timestamp())
 then raise exception 'reviewed idle Test issuer required'; end if;
end $$;

-- The canonical PM approval is the immutable pre-dispatch registration.
-- A later native task/lease association (#646/#647) remains mandatory for native recovery.
-- A clearance binds the exact registration hash, not a mutable work-item label.
create or replace view foundry648.native_private_clearance with (security_barrier=true) as
select w.id work_id, a.id approval_id, c.id clearance_id, c.conditions packet,
       least(a.expires_at,c.expires_at) deadline, c.authorized_by issuer_login,
       r.authorization_request_id rid, r.task_id, r.target_ref, r.project_id,
       r.requesting_profile_id profile_id, r.capability_id, p.org_id,
       i.actor_id issuer_actor
from comind_pm.pm_work_items w
join comind_pm.pm_authorizations a on a.work_item_id=w.id
join comind_pm.pm_authorizations c on c.work_item_id=w.id
join comind.cm_foundry_authorization_request r on w.work_key='WF643-FORGE-'||r.task_id::text
join comind.cm_task t on t.task_id=r.task_id and t.project_id=r.project_id
join comind.cm_foundry_agent_profile p on p.profile_id=r.requesting_profile_id and p.actor_id=r.requesting_actor_id
join comind.cm_actor i on i.org_id=p.org_id and i.kind='service' and i.handle='comind.development'
join comind.cm_foundry_capability cap on cap.capability_id=r.capability_id
where w.status in ('ready','in_progress','review') and w.metadata @> '{"dispatch_authorized":true}'
  and not exists(select from comind_pm.pm_lane_conversation_binding_events e where e.work_item_id=w.id)
  and a.authorization_type='approval' and a.decision='approved' and a.authorized_by_type='human'
  and a.authorized_by='Joseph Hogarth' and a.authorized_by<>c.authorized_by and a.scope='WF643-NATIVE-001' and a.source_system='chatgpt' and length(btrim(a.source_ref))>0
  and a.conditions=jsonb_build_object('request',r.authorization_request_id,'task',t.task_id,
    'target',r.target_ref,'work_item',w.id,'completion','foundry_native_receipt','issue',555,
    'author','FORGE','reviewer','PROOF','environment','isolated','authority','C1',
    'external_usd',0,'local_only',true,'private_only',true,'returns',0)
  and a.effective_at<=clock_timestamp() and a.expires_at>clock_timestamp()
  and a.expires_at<=a.effective_at+interval '24 hours'
  and c.authorization_type='clearance' and c.decision='granted' and c.authorized_by_type='system'
  and c.scope=a.scope and c.source_system='supabase' and length(btrim(c.source_ref))>0
  and c.effective_at>=a.effective_at and c.effective_at<=clock_timestamp()
  and c.expires_at>clock_timestamp() and c.expires_at<=a.expires_at
  and c.conditions = jsonb_build_object('founder',a.authorized_by,'approval',a.id,'work_item',w.id,'dispatch_authorized',true,
    'registration_sha256',encode(sha256(convert_to(a.conditions::text,'UTF8')),'hex'),
    'completion','foundry_native_receipt','issue',555,
    'issuer_actor',i.actor_id,'external_usd',0,'native_route_verified',true,'broker_verified',true,
    'qualification_verified',true,'reviewed',true,
    'signer_login',c.conditions->>'signer_login','author_run',c.conditions->>'author_run','review_run',c.conditions->>'review_run',
    'head',c.conditions->>'head','revision',c.conditions->>'revision',
    'signature_sha256',c.conditions->>'signature_sha256','qualification_sha256',c.conditions->>'qualification_sha256')
  and c.authorized_by='cm_wf643_issuer' and c.conditions->>'signer_login'='cm_wf643_proof_signer'
  and not (c.conditions ?| array['return_key','return_verified','binding','origin'])
  and 2=(select count(*) from pg_roles where rolname in (c.authorized_by,c.conditions->>'signer_login')
     and rolcanlogin and not rolinherit and rolconnlimit=1
     and rolvaliduntil>=least(a.expires_at,c.expires_at)
     and not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication))
  and c.conditions->>'author_run' ~ '^[1-9][0-9]{0,18}$'
  and c.conditions->>'review_run' ~ '^[1-9][0-9]{0,18}$'
  and c.conditions->>'head' ~ '^[a-f0-9]{40}$' and c.conditions->>'revision' ~ '^[a-f0-9]{40}$'
  and c.conditions->>'signature_sha256' ~ '^[a-f0-9]{64}$'
  and c.conditions->>'qualification_sha256' ~ '^[a-f0-9]{64}$'
  and not exists(select from comind_pm.pm_authorizations x where x.work_item_id=w.id and x.id not in (a.id,c.id))
  and i.actor_id='c4e472cc-fab7-41c9-9a61-7b9ff84d473b' and i.actor_id<>p.actor_id
  and r.project_id='b5769bec-ad57-487a-afbc-2c473778c6ba'
  and exists(select from comind.cm_project pr where pr.project_id=r.project_id and pr.meta->>'environment'='isolated')
  and exists(select from agcol004.case_binding cb where cb.project_id=r.project_id)
  and p.profile_id='6bd538e5-0ff8-4a6a-b7d3-1c4d1472b61b' and p.role_code='agcol_004_forge'
  and p.authority_ceiling='C1' and p.status='active' and p.retired_at is null and p.runtime_defaults @> '{"paid_provider_allowed":false}'
  and exists(select from agcol004.agent_principal ap where ap.profile_id=p.profile_id and ap.enabled)
  and exists(select from comind.cm_foundry_agent_profile v join agcol004.agent_principal ap using(profile_id)
    where v.profile_id='30c14d03-745e-48c4-9e77-d0cc45ff4795' and v.role_code='agcol_004_proof'
      and v.org_id=p.org_id and v.actor_id not in (p.actor_id,i.actor_id)
      and v.status='active' and v.retired_at is null and ap.enabled)
  and t.title='WF643-NATIVE-001 / #555 checklist' and r.target_ref=encode(sha256(convert_to(
    jsonb_build_array(t.task_id,t.title,t.description,p.profile_id,p.role_code,p.instruction_version)::text,'UTF8')),'hex')
  and r.status in ('pending','approved')
  and not exists(select from comind.cm_foundry_authorization_request other where other.task_id=t.task_id and other.authorization_request_id<>r.authorization_request_id)
  and r.environment='isolated' and r.authority_level='C1' and r.target_kind='private_output'
  and cap.capability_code='agcol004.private.draft' and cap.adapter='agcol004' and cap.action='draft' and cap.target_kind='private_output' and cap.max_authority='C1' and not cap.cost_bearing
  and not exists(select from agcol004.live_task l where l.tid=t.task_id);
revoke all on foundry648.native_private_clearance from public,anon,authenticated,service_role;

create or replace view foundry648.private_clearance with (security_barrier=true) as
select w.id work_id, a.id approval_id, c.id clearance_id, c.conditions packet,
       least(a.expires_at,c.expires_at) deadline, c.authorized_by issuer_login,
       r.authorization_request_id rid, r.task_id, r.target_ref, r.project_id,
       r.requesting_profile_id profile_id, r.capability_id, p.org_id,
       i.actor_id issuer_actor
from comind_pm.pm_work_items w
join comind_pm.pm_lane_conversation_binding_events b on b.work_item_id=w.id
join comind_pm.pm_authorizations a on a.work_item_id=w.id
join comind_pm.pm_authorizations c on c.work_item_id=w.id
join comind.cm_foundry_authorization_request r on w.work_key='WF643-FORGE-'||r.task_id::text
join comind.cm_task t on t.task_id=r.task_id and t.project_id=r.project_id
join comind.cm_foundry_agent_profile p on p.profile_id=r.requesting_profile_id and p.actor_id=r.requesting_actor_id
join comind.cm_actor i on i.org_id=p.org_id and i.kind='service' and i.handle='comind.development'
join comind.cm_foundry_capability cap on cap.capability_id=r.capability_id
where w.status in ('ready','in_progress','review') and w.metadata @> '{"dispatch_authorized":true}'
  and b.event_type='bound' and b.supersedes_event_id is null
  and not exists(select from comind_pm.pm_lane_conversation_binding_events e where e.work_item_id=w.id and e.id<>b.id)
  and a.authorization_type='approval' and a.decision='approved' and a.authorized_by_type='human'
  and a.authorized_by='Joseph Hogarth' and a.authorized_by<>c.authorized_by and a.scope='WF643-REAL-001' and a.source_system='chatgpt' and length(btrim(a.source_ref))>0
  and a.conditions=jsonb_build_object('request',r.authorization_request_id,'task',t.task_id,
    'target',r.target_ref,'binding',b.id,'origin',b.external_conversation_id,
    'author','FORGE','reviewer','PROOF','environment','isolated','authority','C1',
    'external_usd',0,'local_only',true,'private_only',true,'returns',1)
  and a.effective_at<=clock_timestamp() and a.expires_at>clock_timestamp()
  and a.expires_at<=a.effective_at+interval '24 hours'
  and c.authorization_type='clearance' and c.decision='granted' and c.authorized_by_type='system'
  and c.scope=a.scope and c.source_system='supabase' and length(btrim(c.source_ref))>0
  and c.effective_at>=a.effective_at and c.effective_at<=clock_timestamp()
  and c.expires_at>clock_timestamp() and c.expires_at<=a.expires_at
  and c.conditions @> jsonb_build_object('founder',a.authorized_by,'approval',a.id,'binding',b.id,'dispatch_authorized',true,
    'issuer_actor',i.actor_id,'external_usd',0,'return_verified',true,'broker_verified',true,
    'qualification_verified',true,'reviewed',true)
  and c.conditions->>'signer_login'<>c.authorized_by
  and exists(select from pg_roles where rolname=c.conditions->>'signer_login' and rolcanlogin
        and not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication))
  and c.conditions->>'author_run' ~ '^[1-9][0-9]{0,18}$'
  and c.conditions->>'review_run' ~ '^[1-9][0-9]{0,18}$'
  and c.conditions->>'head' ~ '^[a-f0-9]{40}$' and c.conditions->>'revision' ~ '^[a-f0-9]{40}$'
  and c.conditions->>'signature_sha256' ~ '^[a-f0-9]{64}$'
  and c.conditions->>'qualification_sha256' ~ '^[a-f0-9]{64}$'
  and length(btrim(c.conditions->>'return_key'))>0
  and not exists(select from comind_pm.pm_authorizations x where x.work_item_id=w.id and x.id not in (a.id,c.id))
  and i.actor_id='c4e472cc-fab7-41c9-9a61-7b9ff84d473b' and i.actor_id<>p.actor_id
  and r.project_id='b5769bec-ad57-487a-afbc-2c473778c6ba'
  and p.profile_id='6bd538e5-0ff8-4a6a-b7d3-1c4d1472b61b' and p.role_code='agcol_004_forge'
  and p.status='active' and p.retired_at is null and p.runtime_defaults @> '{"paid_provider_allowed":false}'
  and exists(select from agcol004.agent_principal ap where ap.profile_id=p.profile_id and ap.enabled)
  and exists(select from comind.cm_foundry_agent_profile v join agcol004.agent_principal ap using(profile_id)
    where v.profile_id='30c14d03-745e-48c4-9e77-d0cc45ff4795' and v.role_code='agcol_004_proof'
      and v.org_id=p.org_id and v.actor_id not in (p.actor_id,i.actor_id)
      and v.status='active' and v.retired_at is null and ap.enabled)
  and t.title like 'WF643-REAL-001%' and r.target_ref=encode(sha256(convert_to(
    jsonb_build_array(t.task_id,t.title,t.description,p.profile_id,p.role_code,p.instruction_version)::text,'UTF8')),'hex')
  and r.environment='isolated' and r.authority_level='C1' and r.target_kind='private_output'
  and cap.capability_code='agcol004.private.draft' and cap.adapter='agcol004' and cap.action='draft' and not cap.cost_bearing
  and not exists(select from agcol004.live_task l where l.tid=t.task_id)
union all
select * from foundry648.native_private_clearance;
revoke all on foundry648.private_clearance from public,anon,authenticated,service_role;

-- Preserve all native approvals and clearances. Append revocations; do not edit history.
create or replace function foundry648.guard_native_authorization_history()
returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if old.scope='WF643-NATIVE-001' then
   raise exception 'native authorization history is append-only';
 end if;
 if tg_op='UPDATE' and new.scope='WF643-NATIVE-001' then
   raise exception 'native authorization requires a fresh registration';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function foundry648.guard_native_authorization_history() from public,anon,authenticated,service_role;
create or replace trigger guard_native_authorization_history
before update or delete on comind_pm.pm_authorizations
for each row execute function foundry648.guard_native_authorization_history();
commit;
