-- Roll back every fixture and grant. Run in the isolated enrolled project only.
begin;
-- Within this rollback transaction only, isolate existing read grants from fixtures.
update comind.cm_foundry_capability_grant g set revoked_at=clock_timestamp()
from agcol004.case_binding b,comind.cm_foundry_capability c
where g.project_id=b.project_id and g.capability_id=c.capability_id
 and c.capability_code='agcol004.assignment.read' and g.environment='isolated' and g.revoked_at is null;
do $test$
declare a record; fixture uuid; imp uuid; issuer uuid; target text; competing uuid; rival uuid; n int:=0; recipient name;
begin
 if has_function_privilege('agcol004_delivery','agcol004.provision_reads()','execute') then raise exception 'dispatcher can issue grants';end if;
 for a in select p.*,b.project_id,ap.principal from agcol004.agent_principal ap
  join comind.cm_foundry_agent_profile p using(profile_id) cross join agcol004.case_binding b
  join comind.cm_project j using(project_id) where ap.enabled and j.meta->>'environment'='isolated'
 loop
  if has_function_privilege(a.principal,'agcol004.provision_reads()','execute') then raise exception 'agent can issue grants';end if;
  select actor_id into strict issuer from comind.cm_actor where org_id=a.org_id and kind='service' and handle='comind.development';
  insert into comind.cm_task(project_id,title,description,status,priority)
   values(a.project_id,'AGCOL-004 scoped read test','Rollback only','todo',1) returning task_id into fixture;
  imp:=comind.open_ce_improvement(a.project_id,fixture,a.actor_id,'Read fixture','test','Rollback only',array[]::uuid[],null,'test',fixture::text);
  perform agcol004.route_assignments();
  select v.target into strict target from agcol004.assignment_candidates v where v.task_id=fixture;
  perform agcol004.provision_reads();
  if exists(select from comind.cm_foundry_authorization_request where task_id=fixture and status='approved') then raise exception 'unreviewed';end if;
  perform comind.record_ce_improvement_event(imp,issuer,'approved','success','Rollback-only approval',
    jsonb_build_object('profile_id',a.profile_id,'target_ref',target,'capability','agcol004.assignment.read'),'test',fixture::text);
  insert into comind.cm_task(project_id,title,description,status,priority)
   values(a.project_id,'AGCOL-004 second scoped read','Rollback only','todo',2) returning task_id into competing;
  rival:=comind.open_ce_improvement(a.project_id,competing,a.actor_id,'Second read fixture','test','Rollback only',array[]::uuid[],null,'test',competing::text);
  perform agcol004.route_assignments();
  select v.target into strict target from agcol004.assignment_candidates v where v.task_id=competing;
  perform comind.record_ce_improvement_event(rival,issuer,'approved','success','Rollback-only second approval',
    jsonb_build_object('profile_id',a.profile_id,'target_ref',target,'capability','agcol004.assignment.read'),'test',competing::text);
  begin
   if agcol004.provision_reads()<>1 then raise exception 'missing grant for %',a.display_name; end if;
   raise exception using errcode='Z0123';
  exception when sqlstate 'Z0123' then null; end;
  if agcol004.provision_reads()<>1 or agcol004.provision_reads()<>0 then raise exception 'recovery or replay';end if;
  if not exists(select from comind.cm_foundry_authorization_request where task_id=competing and status='pending')
  then raise exception 'second grant bypassed active scope';end if;
  update comind.cm_foundry_authorization_request set status='cancelled' where task_id=competing;
  select principal into strict recipient from agcol004.agent_principal where enabled and profile_id<>a.profile_id limit 1;
  execute format('set local role %I',recipient);
  if exists(select from agcol004.claim_assignment() where task_id=fixture) then raise exception 'wrong principal';end if;
  reset role;
  execute format('set local role %I',a.principal);
  if not exists(select from agcol004.claim_assignment() where task_id=fixture and epoch=1 and brief='Rollback only') then raise exception 'claim missing %',a.display_name;end if;
  reset role;
  update comind.cm_foundry_capability_grant set revoked_at=clock_timestamp() where scope->>'task_id'=fixture::text;
  update comind.cm_foundry_work_lease set lease_expires_at=clock_timestamp()-interval '1 second' where task_id=fixture;
  if agcol004.provision_reads()<>0 then raise exception 'regrant'; end if;
  execute format('set local role %I',a.principal);
  if exists(select from agcol004.claim_assignment() where task_id=fixture) then raise exception 'revocation ignored'; end if;
  reset role;
  n:=n+1;
 end loop;
 if n<>17 then raise exception 'unexpected agent roster %',n;end if;
end $test$;
select '17 agent rollback checks passed' as proof;
rollback;
