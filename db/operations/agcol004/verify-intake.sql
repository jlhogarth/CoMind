-- Test only. All synthetic permissions and claims roll back.
begin;
-- Within this rollback transaction only, isolate existing read grants from fixtures.
update comind.cm_foundry_capability_grant g set revoked_at=clock_timestamp()
from agcol004.case_binding b,comind.cm_foundry_capability c
where g.project_id=b.project_id and g.capability_id=c.capability_id
 and c.capability_code='agcol004.assignment.read' and g.environment='isolated' and g.revoked_at is null;
do $test$
declare a record; other_role name; fixture uuid; imp uuid; reviewer uuid; req uuid;
 x record; n int; first_token uuid;
begin
 select p.*,b.project_id,b.principal into strict a from comind.cm_foundry_agent_profile p
 join (select ap.profile_id,ap.principal,cb.project_id from agcol004.agent_principal ap
 cross join agcol004.case_binding cb where ap.enabled) b using(profile_id)
 where p.role_code='agcol_004_branding_strategist';
 select principal into strict other_role from agcol004.agent_principal
 where enabled and principal<>a.principal limit 1;
 insert into comind.cm_actor(org_id,kind,handle,display_name)
 values(a.org_id,'service','fixture-'||gen_random_uuid(),'Rollback-only test reviewer') returning actor_id into reviewer;
 insert into comind.cm_task(project_id,title,description,status,priority)
 values(a.project_id,'AGCOL-004 synthetic intake test','Rollback only','todo',1) returning task_id into fixture;
 imp:=comind.open_ce_improvement(a.project_id,fixture,a.actor_id,'Intake fixture','test','Rollback only',array[]::uuid[],null,'test',fixture::text);
 begin
  perform agcol004.route_assignments();
  if not exists(select from comind.cm_foundry_work_lease where task_id=fixture) then raise exception 'intake missing'; end if;
  raise exception using errcode='Z0100';
 exception when sqlstate 'Z0100' then null; end;
 if exists(select from comind.cm_foundry_work_lease where task_id=fixture) then raise exception 'partial write'; end if;
 set local role agcol004_delivery;
 perform agcol004.route_assignments();
 if agcol004.route_assignments()<>0 then raise exception 'duplicate routing'; end if;
 reset role;
 select authorization_request_id into strict req from comind.cm_foundry_authorization_request where task_id=fixture and status='pending';
 if not exists(select from comind.cm_foundry_work_lease where task_id=fixture and not_before='infinity' and attempt_count=0) then raise exception 'unsafe queue'; end if;
 execute format('set local role %I',a.principal);
 if exists(select from agcol004.claim_assignment()) then raise exception 'pending disclosure'; end if;
 reset role;
 update comind.cm_task set description='Revised for review' where task_id=fixture;
 begin
  if agcol004.route_assignments()<>1 then raise exception 'stale request was not replaced'; end if;
  if agcol004.route_assignments()<>0 then raise exception 'replacement replay'; end if;
  if not exists(select from comind.cm_foundry_authorization_request where authorization_request_id=req and status='cancelled')
   or (select count(*) from comind.cm_foundry_authorization_request r
       join agcol004.assignment_candidates v using(task_id)
       where r.task_id=fixture and r.target_ref=v.target and r.status='pending'
         and r.evidence_refs->>1=req::text)<>1 then raise exception 'replacement provenance'; end if;
  raise exception using errcode='Z0101';
 exception when sqlstate 'Z0101' then null; end;
 if not exists(select from comind.cm_foundry_authorization_request where authorization_request_id=req and status='pending')
 then raise exception 'interrupted replacement lost original'; end if;
 update comind.cm_task set description='Rollback only' where task_id=fixture;
 perform comind.record_ce_improvement_event(imp,reviewer,'approved','success','Rollback only','{}','test',fixture::text);
 select * into strict x from agcol004.assignment_candidates where task_id=fixture;
 update comind.cm_foundry_authorization_request set status='approved' where authorization_request_id=req;
 insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,effective_until)
 values(req,'approved',reviewer,'Rollback only',now()+interval '2 minutes');
 insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
 values(a.profile_id,x.capability_id,a.org_id,a.project_id,'isolated','C1',jsonb_build_object('task_id',fixture,'target_ref',x.target),reviewer,'Rollback only',now()+interval '2 minutes');
 execute format('set local role %I',other_role);
 if exists(select from agcol004.claim_assignment() where task_id=fixture) then raise exception 'wrong agent'; end if;
 reset role;
 update comind.cm_task set description='Modified' where task_id=fixture;
 if agcol004.route_assignments()<>0 then raise exception 'decided request replaced'; end if;
 execute format('set local role %I',a.principal);
 if exists(select from agcol004.claim_assignment() where task_id=fixture) then raise exception 'stale approval'; end if;
 reset role;
 update comind.cm_task set description='Rollback only' where task_id=fixture;
 execute format('set local role %I',a.principal);
 select token into strict first_token from agcol004.claim_assignment() where task_id=fixture and epoch=1 and brief='Rollback only';
 if exists(select from agcol004.claim_assignment() where task_id=fixture) then raise exception 'duplicate claim'; end if;
 reset role;
 update comind.cm_foundry_work_lease set lease_expires_at=clock_timestamp()-interval '1 second' where task_id=fixture;
 execute format('set local role %I',a.principal);
 select count(*) into n from agcol004.claim_assignment() where task_id=fixture and epoch=2 and token<>first_token;
 reset role;
 if n<>1 then raise exception 'reclaim failed'; end if;
 if comind.cm_foundry_finish_work(fixture,a.principal,first_token,1,true) then raise exception 'stale worker'; end if;
 update agcol004.agent_principal set enabled=false where profile_id=a.profile_id;
 update comind.cm_foundry_work_lease set lease_expires_at=clock_timestamp()-interval '1 second' where task_id=fixture;
 execute format('set local role %I',a.principal);
 if exists(select from agcol004.claim_assignment() where task_id=fixture) then raise exception 'stop ignored'; end if;
 reset role;
end $test$;
select 'passed' as rollback_suite;
rollback;
