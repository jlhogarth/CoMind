begin;
-- Renewable private-draft execution grants. The independent issuer alone may
-- invoke this; the worker and dispatcher retain their existing rights.
-- Policy: one exact zero-cost C1 draft, 15-minute window, five-minute lead,
-- capped by the original request and independent decision. No renewal of reads.
create or replace function agcol004.renew_private_grants() returns integer
language plpgsql security invoker set search_path=pg_catalog as $renew$
declare x record; n integer:=0; at_time timestamptz; next_expiry timestamptz;
begin
 if not pg_try_advisory_xact_lock(hashtext('agcol004.assignment.intake')) then return 0; end if;
 for x in
  select g.grant_id,g.expires_at,r.authorization_request_id,d.authorization_decision_id,
    d.decided_by_actor_id,r.task_id,l.fencing_epoch,
    least(r.expires_at,d.effective_until) as horizon
  from agcol004.work_scope s
  join comind.cm_foundry_capability_grant g on g.grant_id=s.gid
  join comind.cm_foundry_authorization_request r on r.authorization_request_id=s.rid
  join comind.cm_foundry_authorization_decision d using(authorization_request_id)
  join comind.cm_task t on t.task_id=s.task_id
  join comind.cm_foundry_work_lease l on l.task_id=t.task_id
  join comind.cm_foundry_agent_profile p on p.profile_id=s.profile_id
  join agcol004.agent_principal a on a.profile_id=p.profile_id
  join comind.cm_project j on j.project_id=r.project_id
  join comind.cm_foundry_capability c on c.capability_id=r.capability_id
  join agcol004.case_binding b on b.project_id=j.project_id
  where l.not_before='infinity' and l.state in ('ready','leased')
    and l.attempt_count<l.max_attempts
    and g.revoked_at is null and g.expires_at>clock_timestamp()
    and g.expires_at<=clock_timestamp()+interval '5 minutes'
    and d.effective_until<=d.decided_at+interval '7 days'
    and r.expires_at is not null and r.expires_at=d.effective_until
    and (select count(*) from comind.cm_foundry_authorization_decision z
         where z.authorization_request_id=r.authorization_request_id)=1
    and d.policy_refs = jsonb_build_array('AGCOL-004',r.target_ref,jsonb_build_object(
      'renewal','agcol004.private.draft/v1','budget_usd',0,
      'request_id',r.authorization_request_id,'project_id',r.project_id,
      'profile_id',r.requesting_profile_id,'capability_id',r.capability_id,
      'task_id',r.task_id,'target_ref',r.target_ref,
      'environment','isolated','authority','C1'))
    and not exists(select from agcol004.private_output o where o.task_id=t.task_id)
  order by g.expires_at,g.grant_id limit 32
  for update of l,t,r,d,g,p,a,j,c,b skip locked
 loop
  at_time:=clock_timestamp();
  next_expiry:=least(x.horizon,at_time+interval '15 minutes');
  if next_expiry<=x.expires_at then continue; end if;
  -- Recheck the authoritative scoped view after locks, then the precise
  -- grant expiry at update. No scope, lease, decision or identity mutation.
  if not exists(select from agcol004.work_scope s where s.gid=x.grant_id
      and s.rid=x.authorization_request_id and s.task_id=x.task_id) then continue; end if;
  update comind.cm_foundry_capability_grant set expires_at=next_expiry
   where grant_id=x.grant_id and revoked_at is null
    and expires_at=x.expires_at and expires_at>clock_timestamp();
  if not found then continue; end if;
  insert into comind.cm_audit_log(actor_id,action,target_table,target_id,details)
   values(x.decided_by_actor_id,'agcol004.private_grant.renewed',
    'cm_foundry_capability_grant',x.grant_id,
    jsonb_build_object('request_id',x.authorization_request_id,'decision_id',x.authorization_decision_id,
      'task_id',x.task_id,'epoch',x.fencing_epoch,'old_expiry',x.expires_at,
      'new_expiry',next_expiry,'hard_expiry',x.horizon));
  n:=n+1;
 end loop;
 return n;
end $renew$;
revoke all on function agcol004.renew_private_grants() from public,anon,authenticated,service_role,agcol004_delivery;

-- Run separately as the Test installer. The dispatcher and agents cannot issue grants.
create or replace function agcol004.provision_reads() returns integer
language plpgsql security invoker set search_path=pg_catalog as $policy$
declare x record; n integer:=0; until_at timestamptz;
begin
 if not pg_try_advisory_xact_lock(hashtext('agcol004.assignment.intake')) then return 0; end if;
 -- The existing partial unique index permits one unrevoked project grant per profile.
 update comind.cm_foundry_capability_grant g set revoked_at=clock_timestamp()
 from agcol004.case_binding b, comind.cm_foundry_capability c
 where g.project_id=b.project_id and g.capability_id=c.capability_id
 and c.capability_code='agcol004.assignment.read' and g.environment='isolated'
 and g.revoked_at is null and g.expires_at<=now()
 and g.grant_reason like 'AGCOL-004 read-only assignment. Request %';
 for x in
  select v.*,r.authorization_request_id,authority.actor_id as issuer,e.event_id,e.created_at as approved_at
  from agcol004.assignment_candidates v
  join comind.cm_task t using(task_id)
  join comind.cm_foundry_work_lease l using(task_id)
  join comind.cm_foundry_authorization_request r using(task_id)
  join comind.v_ce_improvement_state i on i.improvement_id=v.improvement_id
  join comind.cm_ce_improvement_event e on e.event_id=i.latest_event_id
  join comind.cm_actor authority on authority.org_id=v.org_id and authority.kind='service'
    and authority.handle='comind.development' and authority.actor_id<>v.actor_id
  join comind.cm_actor reviewer on reviewer.actor_id=e.actor_id and reviewer.org_id=v.org_id
  where v.current_state='approved' and e.event_type='approved' and e.outcome='success'
   and (reviewer.actor_id=authority.actor_id or (reviewer.kind='person' and reviewer.handle='joseph.hogarth'))
   and e.details->>'target_ref'=v.target and e.details->>'profile_id'=v.profile_id::text
   and e.details->>'capability'='agcol004.assignment.read'
   and e.created_at>now()-interval '7 days' and e.created_at<=now()
   and l.state='ready' and l.not_before='infinity' and l.attempt_count=0
   and r.status='pending' and r.expires_at is null and r.target_ref=v.target
   and r.project_id=v.project_id and r.requesting_profile_id=v.profile_id
   and r.requesting_actor_id=v.actor_id and r.capability_id=v.capability_id
   and r.target_kind='assignment' and r.environment='isolated' and r.authority_level='C1'
   and r.reason='Automatic intake on behalf of assigned profile. Request only. No execution or provider approval.'
   and r.evidence_refs->>0=v.improvement_id::text
   and not exists(select from comind.cm_foundry_authorization_decision d where d.authorization_request_id=r.authorization_request_id)
   and not exists(select from comind.cm_foundry_capability_grant g
       where g.profile_id=v.profile_id and g.capability_id=v.capability_id
       and g.scope->>'task_id'=v.task_id::text)
   and not exists(
   select from comind.cm_foundry_authorization_request z
   where z.task_id=v.task_id and z.authorization_request_id<>r.authorization_request_id
    and not (z.status='cancelled' and z.target_ref<>v.target
      and z.requesting_profile_id=v.profile_id and z.requesting_actor_id=v.actor_id
      and z.capability_id=v.capability_id and z.project_id=v.project_id
      and z.environment='isolated' and z.authority_level='C1' and z.target_kind='assignment'
      and z.reason='Automatic intake on behalf of assigned profile. Request only. No execution or provider approval.'
      and exists(select from comind.cm_foundry_authorization_request successor
        where successor.task_id=v.task_id and successor.evidence_refs->>1=z.authorization_request_id::text
          and successor.evidence_refs->>0=v.improvement_id::text)
      and not exists(select from comind.cm_foundry_authorization_decision old
        where old.authorization_request_id=z.authorization_request_id)))
  order by v.priority,v.task_id limit 32 for update of t,l,r skip locked
 loop
  -- Recheck inside the loop so two pending tasks for one agent cannot roll back other agents.
  if exists(select from comind.cm_foundry_capability_grant g
            where g.profile_id=x.profile_id and g.capability_id=x.capability_id
              and g.project_id=x.project_id and g.environment='isolated' and g.revoked_at is null)
  then continue; end if;
  until_at:=x.approved_at+interval '7 days';
  update comind.cm_foundry_authorization_request set status='approved',expires_at=until_at
   where authorization_request_id=x.authorization_request_id and status='pending';
  if not found then continue; end if;
  insert into comind.cm_foundry_authorization_decision
   (authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,effective_until)
  values(x.authorization_request_id,'approved',x.issuer,'Founder delegated Test brief read only. Exact reviewed assignment.',
   jsonb_build_array('AGCOL-004',x.event_id,x.target),until_at);
  insert into comind.cm_foundry_capability_grant
   (profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
  values(x.profile_id,x.capability_id,x.org_id,x.project_id,'isolated','C1',
   jsonb_build_object('task_id',x.task_id,'target_ref',x.target),x.issuer,
   'AGCOL-004 read-only assignment. Request '||x.authorization_request_id,until_at);
  n:=n+1;
 end loop;
 -- Existing minute-cadence issuer; keep legacy read-count semantics.
 perform agcol004.renew_private_grants();
 return n;
end $policy$;
revoke all on function agcol004.provision_reads() from public,anon,authenticated,agcol004_delivery;
commit;
