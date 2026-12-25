-- Apply to the canonical isolated Foundry Test lane under its existing owner.
begin;
select pg_advisory_xact_lock(hashtext('wf643.live'));
do $$begin
 if exists(select from agcol004.live_run where revoked is null and expires>clock_timestamp())
 or exists(select from agcol004.live_release) then raise exception 'Reconcile active run or release before installation'; end if;
end$$;

create or replace view agcol004.verified_release_inputs with (security_invoker=true) as
select a.agent,a.tid,o.profile_id,o.digest,r.project_id,g.org_id,o.body
from agcol004.live_task a
join agcol004.private_output o on o.task_id=a.tid and o.target=a.target and o.digest=a.digest
join agcol004.agent_principal p on p.profile_id=o.profile_id and p.enabled
join comind.cm_foundry_agent_profile ap on ap.profile_id=p.profile_id and ap.display_name=a.agent
join comind.cm_task t on t.task_id=a.tid
join comind.cm_foundry_work_lease l on l.task_id=t.task_id
join comind.cm_foundry_authorization_request r on r.authorization_request_id=o.request_id
join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id
join comind.cm_foundry_capability k on k.capability_id=g.capability_id and k.capability_code='agcol004.private.draft' and not k.cost_bearing and k.max_authority='C1'
where a.agent in ('RADAR','Scout','PROOF') and a.stored is not null
and o.digest=encode(sha256(convert_to(o.body,'UTF8')),'hex')
and l.state='completed' and l.fencing_epoch=o.epoch and l.lease_token is null
and l.worker_instance_id is null and l.lease_expires_at is null
and r.task_id=t.task_id and r.project_id=t.project_id and r.requesting_profile_id=o.profile_id
and r.target_ref=o.target and r.target_kind='private_output' and r.environment='isolated'
and r.authority_level='C1' and r.status='approved'
and r.requested_at<=o.created_at and o.created_at<r.expires_at
and g.project_id=r.project_id and g.org_id=ap.org_id and g.profile_id=o.profile_id and g.capability_id=r.capability_id
and g.environment='isolated' and g.authority_ceiling='C1' and g.granted_at<=o.created_at
and o.created_at<g.expires_at and g.revoked_at>=o.created_at
and g.scope=jsonb_build_object('request_id',o.request_id,'task_id',t.task_id,'target_ref',o.target)
and (select d.decision='approved' and (d.effective_until is null or o.created_at<d.effective_until)
 from comind.cm_foundry_authorization_decision d where d.authorization_request_id=o.request_id and d.decided_at<=o.created_at
 order by d.decided_at desc,d.authorization_decision_id desc limit 1);

create or replace view agcol004.release_contract with (security_invoker=true) as
select t.tid as downstream,t.target,ap.profile_id,r.project_id,r.org_id,
 'RADAR/'||r.digest||',Scout/'||s.digest as pair,v.digest as verdict,
 encode(sha256(convert_to(jsonb_build_array('wf643.private_handoff.v1',r.project_id,'isolated',t.tid,t.target,
 r.tid,r.digest,s.tid,s.digest,v.tid,v.digest)::text,'UTF8')),'hex') as contract_digest
from agcol004.verified_release_inputs r
join agcol004.verified_release_inputs s using(project_id,org_id)
join agcol004.verified_release_inputs v using(project_id,org_id)
join agcol004.live_task t on t.agent='ATLAS'
join comind.cm_task dst on dst.task_id=t.tid and dst.project_id=r.project_id
join agcol004.work_scope w on w.task_id=t.tid and w.target=t.target and w.display_name=t.agent and w.deadline>now()
join comind.cm_foundry_agent_profile ap on ap.profile_id=w.profile_id and ap.org_id=r.org_id and ap.display_name=t.agent
where r.agent='RADAR' and s.agent='Scout' and v.agent='PROOF'
and r.profile_id<>s.profile_id and v.profile_id not in (r.profile_id,s.profile_id)
and ap.profile_id not in (r.profile_id,s.profile_id,v.profile_id)
and right(v.body,length(E'\nSources RADAR/'||r.digest||',Scout/'||s.digest))=E'\nSources RADAR/'||r.digest||',Scout/'||s.digest
and agcol004.pair_quality(r.body,s.body,v.body);

create or replace view agcol004.authorized_release with (security_invoker=true) as
select c.* from agcol004.release_contract c where exists (
 select from comind.cm_foundry_authorization_request r
 join comind.cm_foundry_capability_grant g on g.capability_id=r.capability_id and g.profile_id=c.profile_id
 and g.project_id=c.project_id and g.org_id=c.org_id
 join comind.cm_foundry_capability k on k.capability_id=r.capability_id and k.capability_code='agcol004.private.draft' and not k.cost_bearing and k.max_authority='C1'
 where r.project_id=c.project_id and r.task_id=c.downstream and r.requesting_profile_id=c.profile_id
 and r.authority_level='C1' and r.environment='isolated' and r.status='approved'
 and r.target_kind='private_handoff' and r.target_ref=c.contract_digest
 and clock_timestamp() between r.requested_at and r.expires_at and r.expires_at>clock_timestamp()
 and g.environment='isolated' and g.authority_ceiling='C1' and g.revoked_at is null
 and g.granted_at<=clock_timestamp() and clock_timestamp()<g.expires_at
 and g.scope=jsonb_build_object('request_id',r.authorization_request_id,'task_id',c.downstream,'target_ref',c.contract_digest)
 and (select d.decision='approved' and d.decided_by_actor_id<>r.requesting_actor_id
 and (d.effective_until is null or d.effective_until>clock_timestamp())
 from comind.cm_foundry_authorization_decision d where d.authorization_request_id=r.authorization_request_id
 and d.decided_at<=clock_timestamp() order by d.decided_at desc,d.authorization_decision_id desc limit 1));

create or replace view agcol004.live_quality with (security_invoker=true) as
select exists(select from agcol004.authorized_release) as eligible;

create or replace function agcol004.require_authorized_release() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if not exists(select from agcol004.authorized_release c where
 (c.downstream,c.pair,c.verdict)=(new.downstream,new.pair,new.verdict))
 then raise exception 'Private handoff lacks matching authority and recovery evidence' using errcode='42501'; end if;
 return new;
end$$;
create or replace trigger require_authorized_release before insert or update on agcol004.live_release
for each row execute function agcol004.require_authorized_release();
revoke all on agcol004.verified_release_inputs,agcol004.release_contract,agcol004.authorized_release from public,anon,authenticated;
revoke all on function agcol004.require_authorized_release() from public,anon,authenticated;
-- Approval may arrive after the reviewer has already stored its receipt.
-- Resume inside live_step, after its existing admission and host checks.
do $migration$
declare
 definition text:=pg_get_functiondef('agcol004.live_step(text,bigint,text,text,text,text)'::regprocedure);
 marker text:='select a.digest into proof from agcol004.live_release';
 prefix text:='insert into agcol004.live_release(downstream,pair,verdict)
 select c.downstream,c.pair,c.verdict from agcol004.authorized_release c where c.downstream=t.tid
 on conflict (downstream) do nothing;
 ';
begin
 if strpos(definition,prefix)>0 then return; end if;
 if array_length(string_to_array(definition,marker),1)<>2 then raise exception 'Reconcile live_step revision'; end if;
 execute replace(definition,marker,prefix||marker);
end$migration$;
commit;
