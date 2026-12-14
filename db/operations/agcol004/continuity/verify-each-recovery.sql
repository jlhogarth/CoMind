-- #643 Test only. Transactional rehearsal, no lasting authority or assignments.
begin;
set local lock_timeout='2s';
do $$ begin
 if (select count(*) from agcol004.duty_matrix)<>17 then raise exception 'Enrolment drift'; end if;
 perform pg_advisory_xact_lock(643,1720);
end $$;
-- Isolate active grants within this rollback only.
update comind.cm_foundry_capability_grant g set revoked_at=clock_timestamp()
from agcol004.duty_matrix d,comind.cm_foundry_capability c
where d.profile_id=g.profile_id and g.project_id=d.project_id and g.capability_id=c.capability_id
 and c.capability_code='agcol004.private.draft' and g.revoked_at is null;
do $$
declare m record; cap uuid; issuer uuid; task uuid; req uuid; target text; ttl timestamptz:=now()+interval '7 days'; n integer:=0;
begin
 perform pg_advisory_xact_lock(hashtext('agcol004.duty_matrix'));
 for m in select v.*,p.org_id,p.actor_id from agcol004.duty_matrix v join comind.cm_foundry_agent_profile p using(profile_id) order by v.profile_id loop
  if m.mandate is null or m.artifact is null or jsonb_typeof(m.predecessors) is distinct from 'array' then raise exception 'Incomplete enrolled mandate'; end if;
  if exists(select from comind.cm_task where project_id=m.project_id and title='WF643 / Isolated recovery test / '||m.display_name) then raise exception 'Existing assignment, reconcile'; end if;
  select capability_id into strict cap from comind.cm_foundry_capability where capability_code='agcol004.private.draft' and not cost_bearing and max_authority='C1';
  select actor_id into strict issuer from comind.cm_actor where org_id=m.org_id and handle='comind.development' and kind='service' and actor_id<>m.actor_id;
  insert into comind.cm_task(project_id,title,description)
  values(m.project_id,'WF643 / Isolated recovery test / '||m.display_name,
    format('Prepare a private %s for the Foundry workforce readiness review. Mandate: %s. Expected predecessors: %s. Read your scoped inbox and feedback. Identify one decision or action, cite accessible evidence and identify any missing inputs. Return a private draft for independent review.',m.artifact,m.mandate,m.predecessors)) returning task_id into task;
  select encode(sha256(convert_to(jsonb_build_array(t.task_id,t.title,t.description,m.profile_id,m.role_code,m.instruction_version)::text,'UTF8')),'hex') into strict target from comind.cm_task t where t.task_id=task;
  insert into comind.cm_foundry_authorization_request(requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs,status,expires_at)
  values(m.profile_id,m.actor_id,cap,m.project_id,task,'C1','isolated','private_output',target,'Scoped workforce readiness review',jsonb_build_array('AGCOL-004','#643',m.enrollment_task,target),'approved',ttl) returning authorization_request_id into req;
  insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,effective_until)
  values(req,'approved',issuer,'Joseph authorized role-specific pickup and performance in Foundry Test.',jsonb_build_array('#643',m.role_code,target),ttl);
  insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
  values(m.profile_id,cap,m.org_id,m.project_id,'isolated','C1',jsonb_build_object('task_id',task,'target_ref',target,'request_id',req),issuer,'WF643 duty review. One private draft.',ttl);
  insert into comind.cm_foundry_work_lease(task_id,not_before) values(task,'infinity');
  
  if not exists(select from agcol004.work_scope where task_id=task and principal=m.principal) then raise exception 'Unusable grant for %',m.display_name; end if;
  n:=n+1;
 end loop;
 if n<>17 then raise exception 'Expected 17 enrolled roles, found %',n; end if;
end $$;
create temporary table tested_roles(name text primary key,epoch bigint,verified boolean) on commit drop;
do $$
declare r record; old_claim jsonb; new_claim jsonb; peer uuid; reply text;
begin
 for r in select * from agcol004.work_scope where title like 'WF643 / Isolated recovery test / %' order by profile_id loop
 select task_id into strict peer from comind.cm_task where project_id=(select project_id from agcol004.case_binding) and title='WF643 / Isolated recovery test / '||case when r.display_name='PROOF' then 'Scout' else 'PROOF' end;
 execute format('set local role %I',r.principal);
 begin perform agcol004.work_private(peer);raise exception 'Cross-scope claim'; exception when insufficient_privilege then null;end;
 old_claim:=agcol004.work_private(r.task_id);
 if old_claim is null or agcol004.work_private(r.task_id) is not null then raise exception 'Bad first claim or duplicate';end if;
 reset role;
 update comind.cm_foundry_work_lease set lease_expires_at=clock_timestamp()-interval '1 second' where task_id=r.task_id;
 execute format('set local role %I',r.principal);
 new_claim:=agcol004.work_private(r.task_id);
 if new_claim is null or new_claim->>'token'=old_claim->>'token' or (new_claim->>'epoch')::bigint<>(old_claim->>'epoch')::bigint+1 then raise exception 'Bad recovery';end if;
 reply:=format('Rollback-only recovery assertion for %s. Exact task %s reclaimed after simulated expiration.',r.display_name,r.task_id);
 begin perform agcol004.work_private(r.task_id,(old_claim->>'epoch')::bigint,(old_claim->>'token')::uuid,reply);raise exception 'Stale write'; exception when insufficient_privilege then null;end;
 perform agcol004.work_private(r.task_id,(new_claim->>'epoch')::bigint,(new_claim->>'token')::uuid,reply);
 begin perform agcol004.work_private(r.task_id,(new_claim->>'epoch')::bigint,(new_claim->>'token')::uuid,reply);raise exception 'Duplicate accepted';exception when insufficient_privilege then null;end;
 reset role;
 insert into tested_roles select r.display_name,o.epoch,true from agcol004.private_output o join comind.cm_foundry_work_lease l using(task_id)
 join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id
 where o.task_id=r.task_id and o.profile_id=r.profile_id and l.state='completed' and l.attempt_count=2 and o.epoch=2 and g.revoked_at is not null and o.digest=encode(sha256(convert_to(reply,'UTF8')),'hex');
 end loop;
 if (select count(*) from tested_roles)<>17 then raise exception 'Incomplete recovery';end if;
end $$;
select * from tested_roles order by name;
rollback;
