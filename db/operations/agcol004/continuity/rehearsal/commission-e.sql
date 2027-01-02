do $seed$
declare a record; id uuid; rid uuid; cap uuid; target text; deadline timestamptz:=now()+interval '30 minutes';
 issuer uuid:='c4e472cc-fab7-41c9-9a61-7b9ff84d473b'; project uuid:='b5769bec-ad57-487a-afbc-2c473778c6ba';
 briefs jsonb:=$briefs${"Admin Board Delegate":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","ATLAS":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","Branding Strategist":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","CoMind Facilitator":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","Comms Agent":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","Compliance Advisor":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","Console Usability Auditor":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","FORGE":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","Insight Synthesizer":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","PROOF":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","RADAR":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","Scout":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","Security Hawk":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","SENTRY":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","SYNAPSE":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","Ticket Manager":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.","VAULT":"Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls."}$briefs$; n int:=0;
begin
 perform pg_advisory_xact_lock(643,1717);
 if not exists(select from cron.job where jobname='agcol004-continuity' and active and command='call agcol004.continuity_tick()') then raise exception 'host missing'; end if;
 if exists(select from comind.cm_task where project_id=project and title like 'Continuity / private contract') then return; end if;
 select capability_id into strict cap from comind.cm_foundry_capability where capability_code='agcol004.private.draft' and not cost_bearing and max_authority='C1' and adapter='agcol004' and action='draft' and target_kind='private_output';
 for a in select p.* from agcol004.agent_principal u join comind.cm_foundry_agent_profile p using(profile_id)
 where u.enabled and p.status='active' and briefs ? p.display_name and p.authority_ceiling='C1' and p.runtime_defaults @> '{"paid_provider_allowed":false}'
 loop
 insert into comind.cm_task(task_id,project_id,title,description) values(gen_random_uuid(),project,'Continuity / private contract',briefs->>a.display_name)
 returning task_id,encode(sha256(convert_to(jsonb_build_array(task_id,title,description,a.profile_id,a.role_code,a.instruction_version)::text,'UTF8')),'hex') into id,target;
 insert into comind.cm_foundry_work_lease(task_id,not_before) values(id,'infinity');
 insert into comind.cm_foundry_authorization_request(requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs,status,expires_at)
 values(a.profile_id,a.actor_id,cap,project,id,'C1','isolated','private_output',target,'WF643-E deterministic continuity test, one private deliverable',jsonb_build_array('https://github.com/jlhogarth/CoMind/issues/643',target),'approved',deadline) returning authorization_request_id into rid;
 insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,effective_until)
 values(rid,'approved',issuer,'L4A scoped workforce activation delegated by Joseph. Private Test draft only.',jsonb_build_array('AGCOL-004','WF643-E',target),deadline);
 insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
 values(a.profile_id,cap,a.org_id,project,'isolated','C1',jsonb_build_object('task_id',id,'target_ref',target,'request_id',rid),issuer,'One WF643-E Test draft. No paid provider or publication.',deadline);
 n:=n+1;
 end loop;
 if n<>17 or (select count(distinct display_name) from agcol004.work_scope where title like 'Continuity / private contract')<>17 then raise exception 'roster mismatch'; end if;
end $seed$;
