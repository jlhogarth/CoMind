-- #648 Test only. Install AFTER #645 fresh admission. No principal, permit or
-- dispatch is created here. Execute is provisioned separately to an isolated login.
begin;
set local search_path=pg_catalog;
do $$
begin
 if to_regprocedure('agcol004.guard_fresh_forge_admission()') is null or
    exists(select from agcol004.forge_host_admission where revoked_at is null and expires_at>clock_timestamp())
 then raise exception 'compatible idle Test admission schema required'; end if;
end $$;
create schema if not exists foundry648;
revoke all on schema foundry648 from public,anon,authenticated,service_role;

-- Each approval and clearance is independently recorded in the existing PM journal.
-- An append-only binding identifies the destination. A later, explicit, scoped
-- clearance must reference that exact event. Never rewrite the registration.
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
  and not exists(select from agcol004.live_task l where l.tid=t.task_id);
revoke all on foundry648.private_clearance from public,anon,authenticated,service_role;

-- Recheck both the service decision and the independent PM journal on every
-- broker operation, including review after the author grant has been closed.
create or replace view foundry648.current_private_admission with (security_barrier=true) as
select h.run_id,h.request_id,h.task_id,h.reviewer_run_id,h.revision,x.work_id
from agcol004.forge_host_admission h
join foundry648.private_clearance x on x.rid=h.request_id and x.target_ref=h.target and x.task_id=h.task_id
join comind.cm_foundry_authorization_request r on r.authorization_request_id=x.rid
join comind.cm_foundry_authorization_decision d using(authorization_request_id)
join comind.cm_task t on t.task_id=h.task_id
where h.revoked_at is null and h.expires_at>clock_timestamp() and h.expires_at<=x.deadline
 and r.status='approved' and r.expires_at>=h.expires_at and d.decision='approved'
 and d.decided_by_actor_id=x.issuer_actor and d.effective_until>=h.expires_at
 and d.policy_refs @> jsonb_build_array(x.approval_id,x.clearance_id,x.target_ref)
 and h.revision=x.packet->>'revision' and h.run_id::text=x.packet->>'author_run'
 and h.reviewer_run_id::text=x.packet->>'review_run'
 and ((t.status='todo' and exists(select from agcol004.work_scope s where s.rid=x.rid and s.deadline>=h.expires_at))
      or (t.status='done' and exists(select from agcol004.private_output o join comind.cm_foundry_capability_grant g using(grant_id)
          where o.task_id=h.task_id and o.request_id=x.rid and o.target=x.target_ref and g.revoked_at>=o.created_at)));
revoke all on foundry648.current_private_admission from public,anon,authenticated,service_role;
-- Enforce the stop at the actual adapter write, even if a caller goes
-- directly to work_private or waits on a lease lock while PM pauses it.
create or replace function foundry648.guard_private_effect()
returns trigger language plpgsql security definer set search_path=pg_catalog as $fn$
declare task uuid:=new.task_id; w uuid;
begin
 if not exists(select from agcol004.forge_host_admission where task_id=task and request_id is not null)
 then return new; end if;
 if current_setting('transaction_isolation')<>'read committed'
    or (not has_table_privilege(session_user,'agcol004.forge_host_admission','select')
        and not (tg_table_schema='agcol004' and tg_table_name='forge_host_admission'
          and exists(select from foundry648.private_clearance where task_id=task
            and packet->>'signer_login'=session_user and issuer_login<>session_user)))
 then raise exception 'private broker required'; end if;
 select id into strict w from comind_pm.pm_work_items
   where work_key='WF643-FORGE-'||task::text and status in ('ready','in_progress','review')
     and metadata @> '{"dispatch_authorized":true}' for share;
 if not exists(select from foundry648.current_private_admission where task_id=task and work_id=w)
 then raise exception 'private clearance no longer current'; end if;
 return new;
end $fn$;
revoke all on function foundry648.guard_private_effect() from public,anon,authenticated,service_role;
create or replace trigger guard_private_claim before update on comind.cm_foundry_work_lease
 for each row when (new.state in ('leased','completed') and (new.state<>old.state or new.fencing_epoch<>old.fencing_epoch))
 execute function foundry648.guard_private_effect();
create or replace trigger guard_private_output before insert on agcol004.private_output
 for each row execute function foundry648.guard_private_effect();
create or replace trigger guard_private_review before insert on agcol004.forge_review_receipt
 for each row execute function foundry648.guard_private_effect();
create or replace trigger guard_private_ballot before update of signed_ballot on agcol004.forge_host_admission
 for each row when (new.signed_ballot is distinct from old.signed_ballot)
 execute function foundry648.guard_private_effect();
commit;
