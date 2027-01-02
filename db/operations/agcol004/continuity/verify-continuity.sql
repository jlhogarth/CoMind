-- Isolated Test only. Never commit the fixture.
begin;
do $$ begin
 if exists(select from agcol004.work_scope) or exists(select from comind.cm_task where title='Continuity / lease receipt') then raise exception 'requires idle scope'; end if;
end $$;
do $seed$
declare a record; id uuid; rid uuid; cap uuid; target text; deadline timestamptz:=now()+interval '30 minutes';
 issuer uuid:='c4e472cc-fab7-41c9-9a61-7b9ff84d473b'; project uuid:='b5769bec-ad57-487a-afbc-2c473778c6ba';
 briefs jsonb:=$briefs${"VAULT":"Generate a deterministic private Test lease receipt only. No external effects."}$briefs$; n int:=0;
begin
 perform pg_advisory_xact_lock(643,1717);
 if not exists(select from cron.job where jobname='agcol004-continuity' and active and command='call agcol004.continuity_tick()') then raise exception 'host missing'; end if;
 if exists(select from comind.cm_task where project_id=project and title like 'Continuity / lease receipt') then raise exception 'existing normal task'; end if;
 select capability_id into strict cap from comind.cm_foundry_capability where capability_code='agcol004.private.draft' and not cost_bearing and max_authority='C1' and adapter='agcol004' and action='draft' and target_kind='private_output';
 for a in select p.* from agcol004.agent_principal u join comind.cm_foundry_agent_profile p using(profile_id)
 where u.enabled and p.status='active' and briefs ? p.display_name and p.authority_ceiling='C1' and p.runtime_defaults @> '{"paid_provider_allowed":false}'
 loop
 insert into comind.cm_task(task_id,project_id,title,description) values(gen_random_uuid(),project,'Continuity / lease receipt',briefs->>a.display_name)
 returning task_id,encode(sha256(convert_to(jsonb_build_array(task_id,title,description,a.profile_id,a.role_code,a.instruction_version)::text,'UTF8')),'hex') into id,target;
 insert into comind.cm_foundry_work_lease(task_id,not_before) values(id,'infinity');
 insert into comind.cm_foundry_authorization_request(requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs,status,expires_at)
 values(a.profile_id,a.actor_id,cap,project,id,'C1','isolated','private_output',target,'WF643-C deterministic continuity test, one private deliverable',jsonb_build_array('https://github.com/jlhogarth/CoMind/issues/643',target),'approved',deadline) returning authorization_request_id into rid;
 insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,effective_until)
 values(rid,'approved',issuer,'L4A scoped workforce activation delegated by Joseph. Private Test draft only.',jsonb_build_array('AGCOL-004','WF643-C',target),deadline);
 insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
 values(a.profile_id,cap,a.org_id,project,'isolated','C1',jsonb_build_object('task_id',id,'target_ref',target,'request_id',rid),issuer,'One WF643-C Test draft. No paid provider or publication.',deadline);
 n:=n+1;
 end loop;
 if n<>1 or (select count(distinct display_name) from agcol004.work_scope where title like 'Continuity / lease receipt')<>1 then raise exception 'roster mismatch'; end if;
end $seed$;
update comind.cm_task set status='blocked' where title='Continuity / lease receipt';
call agcol004.continuity_tick();
do $$ begin
 if exists(select from comind.cm_task join comind.cm_foundry_work_lease using(task_id) where title='Continuity / lease receipt' and attempt_count<>0) then raise exception 'stop failed'; end if;
end $$;
update comind.cm_task set status='todo' where title='Continuity / lease receipt';
savepoint missing_access;
do $$ declare x record; begin
 select * into strict x from agcol004.work_scope where title='Continuity / lease receipt';
 execute format('revoke execute on function agcol004.read_feedback() from %I',x.principal);
end $$;
call agcol004.continuity_tick();
do $$ begin
 if exists(select from comind.cm_task join comind.cm_foundry_work_lease using(task_id) where title='Continuity / lease receipt' and attempt_count<>0) then raise exception 'missing permission claimed'; end if;
end $$;
rollback to missing_access;
call agcol004.continuity_tick();
call agcol004.continuity_tick();
do $$ begin
 if (select count(*) from agcol004.private_output o join comind.cm_task t using(task_id)
 join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id where t.title='Continuity / lease receipt'
 and o.epoch=1 and g.revoked_at is not null and t.status='done')<>1 then raise exception 'normal replay failed'; end if;
end $$;
select 'passed' as normal_stop_and_replay;
rollback;
