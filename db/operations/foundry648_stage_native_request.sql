-- #648: Stage exactly one new held native Test request, not an approval or grant.
-- Apply only after independent review, with native clearance installed and idle.
begin;
set local search_path=pg_catalog;
do $$
declare
 project constant uuid:='b5769bec-ad57-487a-afbc-2c473778c6ba';
 title_text constant text:='WF643-NATIVE-001 / #555 checklist';
 brief constant text:='Produce one private implementation checklist for CoMind issue #555, reconciling the active Development RunBook Volume 02 reader binding, scheduler ownership, read-only viewer preflight, recovery and rollback, and protected Test receipt. Use only authorized existing evidence. Distinguish verified findings from missing evidence. Do not change systems, publish, contact external parties, use paid inference, or return to a ChatGPT conversation. Native Foundry receipt and independent PROOF review required.';
 p record; cap uuid; pm_project uuid; tid uuid; target text;
begin
 perform pg_advisory_xact_lock(hashtext('agcol004.forge_host_admission'));
 if to_regclass('foundry648.native_private_clearance') is null
   or exists(select from agcol004.forge_host_admission where revoked_at is null and expires_at>clock_timestamp())
   or not exists(select from agcol004.case_binding where project_id=project)
 then raise exception 'reviewed idle native Test boundary required'; end if;
 select w.project_id into strict pm_project
 from comind_pm.pm_work_items w join comind.cm_task t on w.work_key='WF643-FORGE-'||t.task_id::text
 where t.project_id=project and t.title like 'WF643-REAL-001%' and w.status='blocked'
   and w.metadata @> '{"dispatch_authorized":false}';
 if pm_project is null then raise exception 'historical PM project binding unavailable'; end if;
 select a.* into strict p from comind.cm_foundry_agent_profile a
 join agcol004.agent_principal ap using(profile_id)
 join comind.cm_project pr on pr.project_id=project and pr.org_id=a.org_id
 where a.profile_id='6bd538e5-0ff8-4a6a-b7d3-1c4d1472b61b' and a.role_code='agcol_004_forge'
   and a.status='active' and a.retired_at is null and a.authority_ceiling='C1' and ap.enabled
   and a.runtime_defaults @> '{"paid_provider_allowed":false}' and pr.meta->>'environment'='isolated';
 select capability_id into strict cap from comind.cm_foundry_capability
 where capability_code='agcol004.private.draft' and adapter='agcol004' and action='draft'
   and target_kind='private_output' and max_authority='C1' and not cost_bearing;
 if exists(select from comind.cm_task where title like 'WF643-NATIVE-001%') then
   if 1<>(select count(*) from comind.cm_task where title like 'WF643-NATIVE-001%')
   or not exists(select from comind.cm_task t
      join comind.cm_foundry_authorization_request r on r.task_id=t.task_id and r.project_id=t.project_id
      join comind.cm_foundry_work_lease l on l.task_id=t.task_id
      join comind_pm.pm_work_items w on w.work_key='WF643-FORGE-'||t.task_id::text
      where t.title=title_text and t.description=brief and t.project_id=project and t.status='todo'
        and r.requesting_profile_id=p.profile_id and r.requesting_actor_id=p.actor_id and r.capability_id=cap
        and r.status='pending' and r.expires_at is null and r.environment='isolated' and r.authority_level='C1'
        and r.target_kind='private_output' and r.target_ref=encode(sha256(convert_to(jsonb_build_array(
          t.task_id,t.title,t.description,p.profile_id,p.role_code,p.instruction_version)::text,'UTF8')),'hex')
        and l.state='ready' and l.not_before='infinity' and l.fencing_epoch=0 and l.attempt_count=0 and l.max_attempts=2
        and w.project_id=pm_project and w.status='blocked' and w.metadata @> '{"dispatch_authorized":false,"completion":"foundry_native_receipt","issue":555}'
        and not exists(select from comind_pm.pm_authorizations a where a.work_item_id=w.id)
        and not exists(select from comind_pm.pm_lane_conversation_binding_events b where b.work_item_id=w.id)
        and not exists(select from comind.cm_foundry_authorization_decision d where d.authorization_request_id=r.authorization_request_id)
        and not exists(select from comind.cm_foundry_capability_grant g where g.scope->>'task_id'=t.task_id::text)
        and not exists(select from agcol004.forge_host_admission h where h.task_id=t.task_id)
        and not exists(select from comind.cm_foundry_authorization_request x where x.task_id=t.task_id and x.authorization_request_id<>r.authorization_request_id))
   then raise exception 'native request collision; reconcile existing effects'; end if;
   return;
 end if;
 insert into comind.cm_task(task_id,project_id,title,description,status) values(gen_random_uuid(),project,title_text,brief,'todo')
 returning task_id,encode(sha256(convert_to(jsonb_build_array(task_id,title,description,p.profile_id,p.role_code,p.instruction_version)::text,'UTF8')),'hex') into tid,target;
 insert into comind.cm_foundry_work_lease(task_id,not_before,max_attempts) values(tid,'infinity',2);
 insert into comind.cm_foundry_authorization_request(requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs)
 values(p.profile_id,p.actor_id,cap,project,tid,'C1','isolated','private_output',target,'Fresh native-only private #555 checklist',jsonb_build_array('https://github.com/jlhogarth/CoMind/issues/555',target));
 insert into comind_pm.pm_work_items(work_key,project_id,title,status,metadata)
 values('WF643-FORGE-'||tid::text,pm_project,title_text,'blocked','{"dispatch_authorized":false,"completion":"foundry_native_receipt","issue":555}');
end $$;
commit;
