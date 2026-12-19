-- CoMind Test only. Preserve all grants, recipients, digests and inbox records.
do $guard$
begin
 if not exists (select from comind.cm_project where project_id=(select project_id from agcol004.case_binding)
   and slug='agcol-004' and meta->>'environment'='isolated') then raise exception 'Wrong Test target'; end if;
 if md5(pg_get_viewdef('agcol004.source_routes'::regclass,true)) <> 'cdc4538463170a2092203b3338712094'
 then raise exception 'Source routes changed since inspection'; end if;
end $guard$;

-- The planner may evaluate recipient predicates before filtering unrelated projects.
create or replace view agcol004.source_routes as
 select e.deliberation_event_id as source_event, t.task_id as recipient_task,
 recipient.profile_id as recipient_profile, encode(sha256(convert_to(e.claim,'UTF8')),'hex') as digest
 from comind.cm_foundry_deliberation d
 join comind.cm_project project using(project_id)
 join comind.cm_foundry_deliberation_participant sender using(deliberation_id)
 join comind.cm_foundry_agent_profile sp on sp.profile_id=sender.profile_id and sp.org_id=project.org_id
 join comind.cm_foundry_deliberation_event e on e.participant_id=sender.participant_id and e.deliberation_id=d.deliberation_id
 join comind.cm_foundry_deliberation_participant recipient on recipient.deliberation_id=d.deliberation_id
 join comind.cm_foundry_agent_profile rp on rp.profile_id=recipient.profile_id and rp.org_id=project.org_id
 join comind.cm_task t on t.project_id=project.project_id and t.title='AGCOL-004 / '||rp.display_name
 where d.deliberation_id=(select discussion_id from agcol004.case_binding) and d.project_id=(select project_id from agcol004.case_binding)
 and project.meta->>'environment'='isolated' and d.status='open' and sp.status='active' and rp.status='active'
 and e.event_type='proposal' and e.evidence_refs->>2='operator-relay:private-test-draft'
 and case when pg_input_is_valid(t.description, 'jsonb') then
   t.description::jsonb->>'profile_id'=rp.profile_id::text
   and t.description::jsonb->'brief'->'deps' ? sp.display_name
 else false end;

do $verify$
begin
 if (select count(*) from agcol004.source_routes) <> 28 or
    (select count(*) from agcol004.delivery_scope) <> 28 or
    (select count(*) from agcol004.source_routes join agcol004.delivery_scope
       using(source_event,recipient_task,recipient_profile,digest)) <> 28
 then raise exception 'Reviewed route manifest changed'; end if;
end $verify$;
