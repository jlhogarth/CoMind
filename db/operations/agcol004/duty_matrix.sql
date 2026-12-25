-- AGCOL-004 / #643. Run once on canonical isolated Test inside one transaction.
create view agcol004.duty_matrix with (security_invoker=true) as
select p.profile_id,p.role_code,p.display_name,p.instruction_version,a.principal,
 b.project_id,a.task_id as enrollment_task,t.description::jsonb #>> '{brief,mandate}' as mandate,
 t.description::jsonb #>> '{brief,artifact}' as artifact,
 t.description::jsonb #> '{brief,deps}' as predecessors
from agcol004.agent_principal a join comind.cm_foundry_agent_profile p using(profile_id)
join agcol004.case_binding b on true
join comind.cm_project j on j.project_id=b.project_id and j.org_id=p.org_id
join comind.cm_task t on t.task_id=a.task_id and t.project_id=b.project_id
where a.enabled and p.status='active' and p.retired_at is null and p.authority_ceiling='C1'
and j.slug='agcol-004' and j.meta->>'environment'='isolated'
and p.runtime_defaults @> '{"paid_provider_allowed":false}' and t.description is json object;
revoke all on agcol004.duty_matrix from public,anon,authenticated;

create function agcol004.my_private_assignments() returns table(task_id uuid, title text, deadline timestamptz)
language sql stable security definer set search_path=pg_catalog as $$
 select s.task_id,s.title,s.deadline from agcol004.work_scope s
 join comind.cm_foundry_work_lease l using(task_id)
 where s.principal=coalesce(nullif(current_setting('role'),'none'),session_user)
 and l.not_before='infinity' and l.attempt_count<l.max_attempts
 and (l.state='ready' or (l.state='leased' and l.lease_expires_at<=statement_timestamp()))
 order by s.deadline,s.task_id
$$;
revoke all on function agcol004.my_private_assignments() from public,anon,authenticated;

do $$
declare m record; cap uuid; issuer uuid; task uuid; req uuid; target text; ttl timestamptz:=now()+interval '7 days'; n integer:=0;
begin
 perform pg_advisory_xact_lock(hashtext('agcol004.duty_matrix'));
 for m in select v.*,p.org_id,p.actor_id from agcol004.duty_matrix v join comind.cm_foundry_agent_profile p using(profile_id) order by v.profile_id loop
  if m.mandate is null or m.artifact is null or jsonb_typeof(m.predecessors) is distinct from 'array' then raise exception 'Incomplete enrolled mandate'; end if;
  if exists(select from comind.cm_task where project_id=m.project_id and title='WF643 / Duty review / '||m.display_name) then raise exception 'Existing assignment, reconcile'; end if;
  select capability_id into strict cap from comind.cm_foundry_capability where capability_code='agcol004.private.draft' and not cost_bearing and max_authority='C1';
  select actor_id into strict issuer from comind.cm_actor where org_id=m.org_id and handle='comind.development' and kind='service' and actor_id<>m.actor_id;
  insert into comind.cm_task(project_id,title,description)
  values(m.project_id,'WF643 / Duty review / '||m.display_name,
    format('Prepare a private %s for the Foundry workforce readiness review. Mandate: %s. Expected predecessors: %s. Read your scoped inbox and feedback. Identify one decision or action, cite accessible evidence and identify any missing inputs. Return a private draft for independent review.',m.artifact,m.mandate,m.predecessors)) returning task_id into task;
  select encode(sha256(convert_to(jsonb_build_array(t.task_id,t.title,t.description,m.profile_id,m.role_code,m.instruction_version)::text,'UTF8')),'hex') into strict target from comind.cm_task t where t.task_id=task;
  insert into comind.cm_foundry_authorization_request(requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs,status,expires_at)
  values(m.profile_id,m.actor_id,cap,m.project_id,task,'C1','isolated','private_output',target,'Scoped workforce readiness review',jsonb_build_array('AGCOL-004','#643',m.enrollment_task,target),'approved',ttl) returning authorization_request_id into req;
  insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,effective_until)
  values(req,'approved',issuer,'Joseph authorized role-specific pickup and performance in Foundry Test.',jsonb_build_array('#643',m.role_code,target),ttl);
  insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
  values(m.profile_id,cap,m.org_id,m.project_id,'isolated','C1',jsonb_build_object('task_id',task,'target_ref',target,'request_id',req),issuer,'WF643 duty review. One private draft.',ttl);
  insert into comind.cm_foundry_work_lease(task_id,not_before) values(task,'infinity');
  execute format('grant execute on function agcol004.my_private_assignments() to %I',m.principal);
  if not exists(select from agcol004.work_scope where task_id=task and principal=m.principal) then raise exception 'Unusable grant for %',m.display_name; end if;
  n:=n+1;
 end loop;
 if n<>17 then raise exception 'Expected 17 enrolled roles, found %',n; end if;
end $$;