-- #643 AGCOL-004. Run only on the isolated Test project after verifying the case.
begin;
insert into comind.cm_foundry_capability
 (capability_code,description,action,target_kind,max_authority,risk_class,cost_bearing,adapter)
values ('agcol004.assignment.read','Read one explicitly authorized Test assignment. No generation, external effects or task completion.',
 'read','assignment','C1','low',false,'agcol004')
on conflict(capability_code) do nothing;

-- Private projection, never a second task store. Bind approval to the exact brief.
create or replace view agcol004.assignment_candidates as
select t.task_id,t.project_id,i.improvement_id,p.actor_id,p.org_id,p.profile_id,
 a.principal,c.capability_id,i.current_state,t.priority,
 i.improvement_id::text||'/'||encode(sha256(convert_to(jsonb_build_array(t.title,t.description,p.instruction_version)::text,'UTF8')),'hex') as target
from agcol004.case_binding b
join comind.cm_project j on j.project_id=b.project_id
join comind.cm_task t on t.project_id=j.project_id
join comind.v_ce_improvement_state i on i.task_id=t.task_id and i.project_id=t.project_id
join comind.cm_foundry_agent_profile p on p.actor_id=i.owner_actor_id and p.org_id=j.org_id
join agcol004.agent_principal a on a.profile_id=p.profile_id
join comind.cm_foundry_capability c on c.capability_code='agcol004.assignment.read'
where a.enabled and t.status='todo' and p.status='active' and p.retired_at is null
 and p.authority_ceiling='C1' and p.authority_floor in ('C0','C1')
 and p.runtime_defaults @> '{"paid_provider_allowed":false}'
 and (p.runtime_defaults->>'environment'='isolated'
      or (not (p.runtime_defaults ? 'environment')
          and p.runtime_defaults @> '{"production_target_allowed":false}'
          and ((p.role_code='console_usability_auditor' and p.runtime_defaults->>'execution_mode'='isolated_local')
            or (p.role_code='emerging_technology_research_analyst' and p.runtime_defaults->>'execution_mode'='isolated'))))
 and j.meta->>'environment'='isolated' and j.slug='agcol-004'
 and c.action='read' and c.adapter='agcol004' and c.target_kind='assignment' and c.max_authority='C1' and not c.cost_bearing
 and i.current_state in ('proposed','approved') and i.current_outcome not in ('blocked','failed','rejected')
 and not exists(select 1 from comind.cm_ce_improvement x where x.task_id=t.task_id and x.improvement_id<>i.improvement_id)
 and not exists(select 1 from comind.cm_mdo_plan_task m where m.task_id=t.task_id)
 and not exists(select 1 from agcol004.agent_principal x where x.task_id=t.task_id)
 and not exists(select 1 from comind.cm_foundry_execution_context x where x.task_id=t.task_id);
revoke all on agcol004.assignment_candidates from public,anon,authenticated;

create or replace function agcol004.route_assignments() returns integer
language plpgsql security definer set search_path=pg_catalog as $fn$
declare x record; n int:=0;
begin
 if not pg_try_advisory_xact_lock(hashtext('agcol004.assignment.intake')) then return 0; end if;
 for x in select v.* from agcol004.assignment_candidates v
 join comind.cm_task t using(task_id)
 where not exists(select 1 from comind.cm_foundry_work_lease l where l.task_id=v.task_id)
 and not exists(select 1 from comind.cm_foundry_authorization_request r where r.task_id=v.task_id)
 order by v.priority,v.task_id limit 32 for update of t skip locked
 loop
  -- Infinite not_before excludes all legacy unscoped workers, including after expiry.
  insert into comind.cm_foundry_work_lease(task_id,state,not_before,max_attempts)
  values(x.task_id,'ready','infinity',3) on conflict(task_id) do nothing;
  if not found then continue; end if;
  insert into comind.cm_foundry_authorization_request
  (requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs)
  values(x.profile_id,x.actor_id,x.capability_id,x.project_id,x.task_id,'C1','isolated','assignment',x.target,
   'Automatic intake on behalf of assigned profile. Request only. No execution or provider approval.',
   jsonb_build_array(x.improvement_id));
  n:=n+1;
 end loop;
 -- A revised brief invalidates a pending automatic request. Keep its audit row.
 -- Never replace a decision, a manual request, an active lease or a stopped task.
 for x in
  select v.*, r.authorization_request_id as previous_id
  from agcol004.assignment_candidates v
  join comind.cm_task t using(task_id)
  join comind.cm_foundry_work_lease l using(task_id)
  join comind.cm_foundry_authorization_request r using(task_id)
  where l.state='ready' and l.not_before='infinity' and l.attempt_count=0
   and r.status='pending' and r.expires_at is null
   and r.project_id=v.project_id and r.requesting_profile_id=v.profile_id
   and r.requesting_actor_id=v.actor_id and r.capability_id=v.capability_id
   and r.target_kind='assignment' and r.environment='isolated' and r.authority_level='C1'
   and r.reason='Automatic intake on behalf of assigned profile. Request only. No execution or provider approval.'
   and r.evidence_refs->>0=v.improvement_id::text and r.target_ref<>v.target
   and not exists(select from comind.cm_foundry_authorization_decision d
                  where d.authorization_request_id=r.authorization_request_id)
   and not exists(select from comind.cm_foundry_authorization_request other
                  where other.task_id=v.task_id and other.authorization_request_id<>r.authorization_request_id
                  and (other.status<>'cancelled' or other.target_ref=v.target))
  order by v.priority,v.task_id limit (32-n) for update of t,l,r skip locked
 loop
  update comind.cm_foundry_authorization_request set status='cancelled'
   where authorization_request_id=x.previous_id and status='pending';
  if not found then continue; end if;
  insert into comind.cm_foundry_authorization_request
  (requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs)
  values(x.profile_id,x.actor_id,x.capability_id,x.project_id,x.task_id,'C1','isolated','assignment',x.target,
   'Automatic intake on behalf of assigned profile. Request only. No execution or provider approval.',
   jsonb_build_array(x.improvement_id,x.previous_id));
  n:=n+1;
 end loop;
 return n;
end $fn$;
revoke all on function agcol004.route_assignments() from public,anon,authenticated;
grant execute on function agcol004.route_assignments() to agcol004_delivery;

-- The host assumes the individual database principal. A historical assignment
-- never supplies authorization for this one. Claim and receipt commit together.
create or replace function agcol004.claim_assignment()
returns table(task_id uuid,brief text,token uuid,epoch bigint,expires timestamptz)
language plpgsql security definer set search_path=pg_catalog as $fn$
declare x record; who name:=coalesce(nullif(current_setting('role'),'none'),session_user);
begin
 select v.task_id as id,t.description,l.state,least(g.expires_at,r.expires_at,d.effective_until,clock_timestamp()+interval '60 seconds') until_at
 into x from agcol004.assignment_candidates v
 join comind.cm_task t on t.task_id=v.task_id
 join comind.cm_foundry_work_lease l on l.task_id=v.task_id
 join comind.cm_foundry_authorization_request r on r.task_id=v.task_id and r.project_id=v.project_id
  and r.requesting_profile_id=v.profile_id and r.requesting_actor_id=v.actor_id and r.capability_id=v.capability_id
  and r.target_kind='assignment' and r.target_ref=v.target and r.environment='isolated' and r.authority_level='C1'
 join comind.cm_foundry_authorization_decision d on d.authorization_request_id=r.authorization_request_id
 join comind.cm_foundry_capability_grant g on g.profile_id=v.profile_id and g.capability_id=v.capability_id
  and g.project_id=v.project_id and g.org_id=v.org_id and g.environment='isolated' and g.authority_ceiling='C1'
  and g.scope=jsonb_build_object('task_id',v.task_id,'target_ref',v.target)
 where v.principal=who and v.current_state='approved' and l.not_before='infinity'
 and l.attempt_count<l.max_attempts and (l.state='ready' or (l.state='leased' and l.lease_expires_at<=clock_timestamp()))
 and g.revoked_at is null and g.granted_at<=now() and g.expires_at>clock_timestamp()
 and r.status='approved' and d.decision='approved' and d.decided_at<=now() and d.effective_until>clock_timestamp()
 and (r.expires_at is null or r.expires_at>clock_timestamp())
 and d.decided_by_actor_id<>v.actor_id and g.granted_by_actor_id<>v.actor_id
 and not exists(select 1 from comind.cm_foundry_authorization_decision z where z.authorization_request_id=r.authorization_request_id and z.decision<>'approved')
 and not exists(
   select from comind.cm_foundry_authorization_request z
   where z.task_id=v.task_id and z.authorization_request_id<>r.authorization_request_id
    and not (z.status='cancelled' and z.target_ref<>v.target
      and z.requesting_profile_id=v.profile_id and z.requesting_actor_id=v.actor_id
      and z.capability_id=v.capability_id and z.project_id=v.project_id
      and z.environment='isolated' and z.authority_level='C1' and z.target_kind='assignment'
      and z.reason='Automatic intake on behalf of assigned profile. Request only. No execution or provider approval.'
      and exists(select from comind.cm_foundry_authorization_request successor
        where successor.task_id=v.task_id and successor.evidence_refs->>1=z.authorization_request_id::text
          and successor.evidence_refs->>0=v.improvement_id::text)
      and not exists(select from comind.cm_foundry_authorization_decision old
        where old.authorization_request_id=z.authorization_request_id)))
 order by v.priority,v.task_id limit 1 for update of l,t skip locked;
 if not found or x.until_at<=clock_timestamp() then return; end if;
 update comind.cm_foundry_work_lease l set state='leased',attempt_count=l.attempt_count+1,
 fencing_epoch=l.fencing_epoch+1,worker_instance_id=who,lease_token=gen_random_uuid(),
 lease_expires_at=x.until_at,first_claimed_at=coalesce(l.first_claimed_at,clock_timestamp()),
 last_claimed_at=clock_timestamp(),updated_at=clock_timestamp()
 where l.task_id=x.id returning l.task_id,l.lease_token,l.fencing_epoch,l.lease_expires_at into task_id,token,epoch,expires;
 insert into comind.cm_foundry_work_lease_event(task_id,event_type,fencing_epoch,worker_instance_id)
 values(x.id,case when x.state='leased' then 'reclaimed' else 'claimed' end,epoch,who);
 brief:=x.description;
 return next;
end $fn$;
revoke all on function agcol004.claim_assignment() from public,anon,authenticated;
do $bind$
declare a record;
begin
 for a in select principal from agcol004.agent_principal where enabled loop
  execute format('grant execute on function agcol004.claim_assignment() to %I',a.principal);
 end loop;
end $bind$;
commit;
