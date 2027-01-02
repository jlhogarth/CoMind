-- AGCOL-004 Test only. Apply once in a transaction as postgres.
create table agcol004.brief_receipt (
 task_id uuid primary key, profile_id uuid not null, target text not null,
 request_id uuid not null, grant_id uuid not null, epoch bigint not null,
 brief_sha256 text not null, received_at timestamptz not null default clock_timestamp()
);
revoke all on agcol004.brief_receipt from public,anon,authenticated,service_role;
alter table agcol004.brief_receipt enable row level security;

create function agcol004.receive_briefs() returns integer language plpgsql security invoker
as $host$
declare a record; c record; n integer:=0;
begin
 if session_user<>'postgres' or current_user<>'postgres' or current_setting('role')<>'none'
 then raise insufficient_privilege; end if;
 if not pg_try_advisory_xact_lock(643,645) then return 0; end if;
 for a in
 select v.task_id,v.profile_id,v.principal,v.target,r.authorization_request_id,g.grant_id
 from agcol004.assignment_candidates v
 join pg_catalog.pg_roles p on p.rolname=v.principal
 join comind.cm_foundry_work_lease l on l.task_id=v.task_id
 join comind.cm_foundry_authorization_request r on r.task_id=v.task_id and r.target_ref=v.target
  and r.requesting_profile_id=v.profile_id and r.capability_id=v.capability_id and r.status='approved'
 join comind.cm_foundry_capability_grant g on g.profile_id=v.profile_id and g.capability_id=v.capability_id
  and g.project_id=v.project_id and g.org_id=v.org_id and g.environment='isolated' and g.authority_ceiling='C1'
  and g.scope=jsonb_build_object('task_id',v.task_id,'target_ref',v.target)
 where v.current_state='approved' and v.principal='agcol004_'||replace(v.profile_id::text,'-','')
 and not (p.rolsuper or p.rolcreaterole or p.rolcreatedb or p.rolcanlogin or p.rolbypassrls or p.rolreplication)
 and pg_has_role('postgres',p.oid,'SET')
 and l.state='ready' and l.not_before='infinity' and l.attempt_count=0 and l.max_attempts>1
 and g.granted_by_actor_id<>v.actor_id
 and not exists(select from comind.cm_foundry_capability_grant h where h.grant_id<>g.grant_id
  and h.profile_id=g.profile_id and h.capability_id=g.capability_id and h.scope=g.scope
  and h.revoked_at is null and h.expires_at>clock_timestamp())
 and g.revoked_at is null and g.granted_at<=now() and g.expires_at>clock_timestamp()
 and not exists(select from agcol004.brief_receipt b where b.task_id=v.task_id)
 order by v.priority,v.task_id limit 17 for update of l,r,g skip locked
 loop
  begin
   execute format('set local role %I',a.principal);
   select * into c from agcol004.claim_assignment();
   reset role;
   if c.task_id is null then continue; end if;
   -- A different claim or a changed binding must leave no lease effects.
   if c.task_id<>a.task_id or c.brief is null or not exists(
    select from agcol004.assignment_candidates v where v.task_id=a.task_id
     and v.target=a.target and v.principal=a.principal and v.current_state='approved')
   then raise sqlstate 'Z0643'; end if;
   insert into agcol004.brief_receipt(task_id,profile_id,target,request_id,grant_id,epoch,brief_sha256)
   values(a.task_id,a.profile_id,a.target,a.authorization_request_id,a.grant_id,c.epoch,
    encode(sha256(convert_to(c.brief,'UTF8')),'hex'));
   if not comind.cm_foundry_finish_work(c.task_id,a.principal::text,c.token,c.epoch,false)
    then raise exception 'Receipt lease lost'; end if;
   n:=n+1;
  exception when sqlstate 'Z0643' then continue;
  end;
 end loop;
 return n;
end $host$;
revoke all on function agcol004.receive_briefs() from public,anon,authenticated,service_role;
select cron.schedule('agcol004-brief-receiver','* * * * *',
 $job$set local search_path=pg_catalog; set local statement_timeout='15s'; select agcol004.receive_briefs()$job$);
