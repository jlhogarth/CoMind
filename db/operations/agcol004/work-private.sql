-- #643 Test private Work adapter. No provider invocation or new queue.
create table if not exists agcol004.private_output(
 task_id uuid primary key references comind.cm_task, profile_id uuid not null,
 request_id uuid not null unique, grant_id uuid not null, epoch bigint not null,
 target text not null, body text not null check(length(btrim(body)) between 80 and 4000),
 digest text not null,
 created_at timestamptz not null default clock_timestamp());
alter table agcol004.private_output enable row level security;
revoke all on agcol004.private_output from public,anon,authenticated,service_role;
create or replace view agcol004.work_scope as
select a.principal,p.profile_id,p.role_code,p.display_name,t.task_id,t.title,t.description,
 r.authorization_request_id rid,g.grant_id gid,r.target_ref target,
 least(g.expires_at,r.expires_at,d.effective_until) deadline
from agcol004.agent_principal a join comind.cm_foundry_agent_profile p using(profile_id)
join agcol004.case_binding b on true join comind.cm_project j on j.project_id=b.project_id and j.org_id=p.org_id
join comind.cm_foundry_authorization_request r on r.project_id=j.project_id and r.requesting_profile_id=p.profile_id and r.requesting_actor_id=p.actor_id
join comind.cm_foundry_capability c on c.capability_id=r.capability_id
join comind.cm_task t on t.task_id=r.task_id and t.project_id=j.project_id
join comind.cm_foundry_authorization_decision d using(authorization_request_id)
join comind.cm_foundry_capability_grant g on g.profile_id=p.profile_id and g.capability_id=c.capability_id
 and g.project_id=j.project_id and g.org_id=p.org_id and g.scope=jsonb_build_object('task_id',t.task_id,'target_ref',r.target_ref,'request_id',r.authorization_request_id)
where a.enabled and p.status='active' and a.principal='agcol004_'||replace(p.profile_id::text,'-','') and p.retired_at is null and p.authority_ceiling='C1'
 and p.runtime_defaults @> '{"paid_provider_allowed":false}' and j.meta->>'environment'='isolated'
 and j.project_id='b5769bec-ad57-487a-afbc-2c473778c6ba'
 and c.capability_code='agcol004.private.draft' and c.adapter='agcol004' and c.action='draft'
 and c.max_authority='C1' and not c.cost_bearing and c.target_kind='private_output'
 and t.status='todo' and r.status='approved' and r.environment='isolated' and r.authority_level='C1'
 and r.target_kind=c.target_kind and r.target_ref=encode(sha256(convert_to(jsonb_build_array(t.task_id,t.title,t.description,p.profile_id,p.role_code,p.instruction_version)::text,'UTF8')),'hex')
 and d.decision='approved' and d.decided_by_actor_id=g.granted_by_actor_id
 and d.decided_by_actor_id='c4e472cc-fab7-41c9-9a61-7b9ff84d473b' and d.decided_by_actor_id<>p.actor_id
 and g.environment='isolated' and g.authority_ceiling='C1' and g.revoked_at is null
 and g.granted_at<=clock_timestamp() and d.decided_at<=clock_timestamp()
 and g.expires_at>clock_timestamp() and d.effective_until>clock_timestamp() and r.expires_at>clock_timestamp()
 and not exists(select from comind.cm_foundry_authorization_decision z where z.authorization_request_id=r.authorization_request_id and z.decision<>'approved')
 and not exists(select from comind.cm_foundry_authorization_request x where x.task_id=t.task_id and x.authorization_request_id<>r.authorization_request_id);
revoke all on agcol004.work_scope from public,anon,authenticated,service_role;
create or replace function agcol004.work_private(id uuid, fence bigint default null, token uuid default null, draft text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $fn$
declare who name:=coalesce(nullif(current_setting('role'),'none'),session_user);
 x record; l comind.cm_foundry_work_lease; old_state text;
begin
 if not exists(select from agcol004.work_scope where task_id=id and principal=who) then raise insufficient_privilege; end if;
 select * into strict l from comind.cm_foundry_work_lease where task_id=id and not_before='infinity' for update;
 select * into strict x from agcol004.work_scope where task_id=id and principal=who for update;
 if draft is null then
  if token is not null or fence is not null or l.attempt_count>=l.max_attempts or
   not (l.state='ready' or (l.state='leased' and l.lease_expires_at<=clock_timestamp())) then return null; end if;
  old_state:=l.state;
  update comind.cm_foundry_work_lease set state='leased',worker_instance_id=who,
   lease_token=gen_random_uuid(),lease_expires_at=least(x.deadline,clock_timestamp()+interval '10 minutes'),
   attempt_count=attempt_count+1,fencing_epoch=fencing_epoch+1,first_claimed_at=coalesce(first_claimed_at,clock_timestamp()),
   last_claimed_at=clock_timestamp(),updated_at=clock_timestamp() where task_id=id returning * into l;
  insert into comind.cm_foundry_work_lease_event(task_id,event_type,fencing_epoch,worker_instance_id)
   values(id,case when old_state='ready' then 'claimed' else 'reclaimed' end,l.fencing_epoch,who);
  return jsonb_build_object('role',x.display_name,'brief',x.description,'epoch',l.fencing_epoch,'token',l.lease_token);
 end if;
 if x.deadline<=clock_timestamp() or l.worker_instance_id is distinct from who::text or l.state<>'leased' or l.lease_token is distinct from token or l.fencing_epoch is distinct from fence or not comind.cm_foundry_finish_work(id,who::text,token,fence,true) then raise insufficient_privilege; end if;
 insert into agcol004.private_output(task_id,profile_id,request_id,grant_id,epoch,target,body,digest)
 values(id,x.profile_id,x.rid,x.gid,fence,x.target,btrim(draft),encode(sha256(convert_to(btrim(draft),'UTF8')),'hex'));
 update comind.cm_task set status='done',updated_at=clock_timestamp() where task_id=id;
 update comind.cm_foundry_capability_grant set revoked_at=clock_timestamp() where grant_id=x.gid;
 return jsonb_build_object('stored',id);
end $fn$;
revoke all on function agcol004.work_private(uuid,bigint,uuid,text) from public,anon,authenticated,service_role;
do $$ declare a record; begin
 for a in select principal from agcol004.agent_principal where enabled and principal='agcol004_'||replace(profile_id::text,'-','') loop
 execute format('grant execute on function agcol004.work_private(uuid,bigint,uuid,text) to %I',a.principal);
 end loop;
end $$;
