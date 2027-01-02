-- One actual database claim and result per virtual hour. Roll back the entire exercise.
begin;
set local statement_timeout='45s';
do $seed$
declare a record; id uuid; rid uuid; cap uuid; target text; deadline timestamptz:=now()+interval '30 minutes';
 issuer uuid:='c4e472cc-fab7-41c9-9a61-7b9ff84d473b'; project uuid:='b5769bec-ad57-487a-afbc-2c473778c6ba';

 h int; n int:=0; seen uuid[]:='{}';
begin
 if not pg_try_advisory_xact_lock(643,1720) or exists(select from agcol004.work_scope) then raise exception 'requires an idle Test worker'; end if;
 perform pg_advisory_xact_lock(643,1717);
 select capability_id into strict cap from comind.cm_foundry_capability where capability_code='agcol004.private.draft' and not cost_bearing and max_authority='C1' and adapter='agcol004' and action='draft' and target_kind='private_output';
 for h in 0..167 loop
 select p.* into strict a from agcol004.agent_principal u join comind.cm_foundry_agent_profile p using(profile_id)
 where u.enabled and p.status='active' and p.authority_ceiling='C1' and p.runtime_defaults @> '{"paid_provider_allowed":false}'
 order by p.profile_id limit 1 offset (h%17);
 insert into comind.cm_task(task_id,project_id,title,description) values(gen_random_uuid(),project,'Continuity / role check','Verify scoped inbox and feedback reads. Produce one deterministic Test capability receipt only. No external effects.')
 returning task_id,encode(sha256(convert_to(jsonb_build_array(task_id,title,description,a.profile_id,a.role_code,a.instruction_version)::text,'UTF8')),'hex') into id,target;
 insert into comind.cm_foundry_work_lease(task_id,not_before) values(id,'infinity');
 insert into comind.cm_foundry_authorization_request(requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs,status,expires_at)
 values(a.profile_id,a.actor_id,cap,project,id,'C1','isolated','private_output',target,'WF643-virtual deterministic continuity test, one private deliverable',jsonb_build_array('https://github.com/jlhogarth/CoMind/issues/643',target),'approved',deadline) returning authorization_request_id into rid;
 insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,effective_until)
 values(rid,'approved',issuer,'L4A scoped workforce activation delegated by Joseph. Private Test draft only.',jsonb_build_array('AGCOL-004','WF643-virtual',target),deadline);
 insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
 values(a.profile_id,cap,a.org_id,project,'isolated','C1',jsonb_build_object('task_id',id,'target_ref',target,'request_id',rid),issuer,'One WF643-virtual Test draft. No paid provider or publication.',deadline);

 call agcol004.continuity_tick();
 call agcol004.continuity_tick();
 if not exists(select from agcol004.private_output o join comind.cm_foundry_work_lease l using(task_id)
 join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id
 where o.task_id=id and o.profile_id=a.profile_id and o.request_id=rid and l.state='completed' and l.attempt_count=1
 and o.epoch=1 and g.revoked_at is not null and o.digest=encode(sha256(convert_to(o.body,'UTF8')),'hex'))
 then raise exception 'virtual hour % failed',h; end if;
 seen:=array_append(seen,a.profile_id);
 n:=n+1;
 end loop;
 if n<>168 or (select count(distinct role_id) from unnest(seen) role_id)<>17 then raise exception 'coverage incomplete'; end if;
end $seed$;
select '168 virtual slots, 17 profiles, 168 replay checks passed' as outcome;
rollback;
