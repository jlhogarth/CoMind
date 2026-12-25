-- Single approved Test work package, separate from the completed historical exercise.
do $seed$
declare a record; id uuid; rid uuid; cap uuid; target text; deadline timestamptz:=now()+interval '7 days';
 issuer uuid:='c4e472cc-fab7-41c9-9a61-7b9ff84d473b'; project uuid:='b5769bec-ad57-487a-afbc-2c473778c6ba';
 briefs jsonb:=$briefs${"RADAR":"Assess sprint readiness from Test host evidence. Identify the single highest risk and release criterion.","ATLAS":"Design the operator interface for queued, claimed, submitted and independently reviewed work. Include stop behavior.","VAULT":"Write the recovery procedure for a lost acknowledgement after a draft commit versus a lost lease before commit.","Scout":"Evaluate the strength of #645 CI, job 14 and historical session evidence for autonomous execution. Identify missing primary proof.","FORGE":"Specify integration steps to connect the private draft adapter to the existing assignment intake without changing BRAND-001.","SENTRY":"Specify negative controls for hold, role substitution and stale lease. Cite observed Test behavior and an outstanding test.","Console Usability Auditor":"Review the proposed workforce status flow for mobile acceptance, including Google sign-in, link routing and touch targets. No live UI verdict.","Security Hawk":"Review credential isolation and delegated identity risks of a shared Work host. Recommend a concrete isolation improvement.","PROOF":"Define acceptance evidence for distinguishing autonomous generation from a human-mediated role submission and from receipt-only delivery.","Compliance Advisor":"Check private draft authority against C1, Test limits, explicit grant expiry and publication boundaries.","Insight Synthesizer":"Design metrics for time to useful output and stall detection. Explain which current counts are comparable.","Ticket Manager":"Draft one acceptance ticket under #643 for the remaining end-to-end specialist delivery gap. No external ticket creation.","SYNAPSE":"Record dissent on continuously polling versus waking workers on demand. Include a measurable resolution criterion.","Branding Strategist":"Draft truthful workforce status labels and microcopy differentiating a brief receipt from a verified specialist result. Separate from BRAND-001.","CoMind Facilitator":"Prepare a decision agenda on workforce activation. Identify delegated actions and founder-only exceptions.","Comms Agent":"Write an unsent operator notice for a stalled draft. Give evidence links and safe next action without promising a completed result.","Admin Board Delegate":"Draft unsigned minutes of the Test workforce readiness review using verified decisions only. No Board action or approval."}$briefs$; n int:=0;
begin
 perform pg_advisory_xact_lock(643,1717);
 if exists(select from comind.cm_task where project_id=project and title like 'WF643-A / %') then return; end if;
 insert into comind.cm_foundry_capability(capability_code,description,action,target_kind,max_authority,risk_class,cost_bearing,adapter)
 values('agcol004.private.draft','One private Test draft via shared Work, no external actions','draft','private_output','C1','low',false,'agcol004')
 on conflict(capability_code) do nothing;
 select capability_id into strict cap from comind.cm_foundry_capability where capability_code='agcol004.private.draft' and not cost_bearing and max_authority='C1' and adapter='agcol004' and action='draft' and target_kind='private_output';
 for a in select p.* from agcol004.agent_principal u join comind.cm_foundry_agent_profile p using(profile_id)
 where u.enabled and p.status='active' and briefs ? p.display_name and p.authority_ceiling='C1' and p.runtime_defaults @> '{"paid_provider_allowed":false}'
 loop
 insert into comind.cm_task(project_id,title,description) values(project,'WF643-A / '||a.display_name,briefs->>a.display_name)
 returning task_id,encode(sha256(convert_to(jsonb_build_array(task_id,title,description,a.profile_id,a.role_code,a.instruction_version)::text,'UTF8')),'hex') into id,target;
 insert into comind.cm_foundry_work_lease(task_id,not_before) values(id,'infinity');
 insert into comind.cm_foundry_authorization_request(requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs,status,expires_at)
 values(a.profile_id,a.actor_id,cap,project,id,'C1','isolated','private_output',target,'WF643-A shared Work readiness review, one private deliverable',jsonb_build_array('https://github.com/jlhogarth/CoMind/issues/643',target),'approved',deadline) returning authorization_request_id into rid;
 insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,effective_until)
 values(rid,'approved',issuer,'L4A scoped workforce activation delegated by Joseph. Private Test draft only.',jsonb_build_array('AGCOL-004','WF643-A',target),deadline);
 insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
 values(a.profile_id,cap,a.org_id,project,'isolated','C1',jsonb_build_object('task_id',id,'target_ref',target,'request_id',rid),issuer,'One WF643-A Test draft. No paid provider or publication.',deadline);
 n:=n+1;
 end loop;
 if n<>17 or (select count(distinct display_name) from agcol004.work_scope where title like 'WF643-A / %')<>17 then raise exception 'roster mismatch'; end if;
end $seed$;
