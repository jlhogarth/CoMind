-- #652 follow-up. Apply only on the authorized Test target after the first two
-- owner migrations and inventory verification. This file registers no schedules.
do $$
begin
 if current_database()<>'postgres'
 or not exists(select from cron.job where jobname='agcol004-private-draft-delivery')
 or not exists(select from cron.job where jobname='foundry648-test-rehearsal')
 or not exists(select from cron.job where jobname='ops-652-watch' and username=current_user)
 then raise exception 'Unexpected Test inventory or scheduler owner'; end if;
end$$;

alter table ops_guard.health
 add column if not exists operator_hold boolean not null default false;

alter table ops_guard.pulse
 add column if not exists identical_policy_since timestamptz not null default clock_timestamp();

create table if not exists ops_guard.recoveries (
 job bigint not null,
 pause_run bigint not null,
 command_sha256 text not null,
 disposition text not null check (disposition in ('no_effect', 'effect_reconciled')),
 evidence_ref text not null check (length(btrim(evidence_ref)) between 8 and 512),
 reconciled_by name not null default current_user,
 resumed_at timestamptz not null default clock_timestamp(),
 primary key(job,pause_run)
);
create or replace function ops_guard.inspect() returns void language plpgsql
security invoker set search_path=pg_catalog as $$
declare j record; r record; h ops_guard.health; sig text; hi bigint; floor_id bigint;
begin
 if not pg_try_advisory_xact_lock(hashtext('ops_guard.652')) then return; end if;
 select started_after into strict floor_id from ops_guard.pulse;
 select coalesce(max(runid),floor_id) into hi from cron.job_run_details;
 for j in select jobid,jobname,active,database,username,command from cron.job
 where database=current_database() and jobname is distinct from 'ops-652-watch' order by jobid loop
 begin
  insert into ops_guard.health(job,label,cursor_id,seen)
  values(j.jobid,j.jobname,floor_id,clock_timestamp()) on conflict(job) do nothing;
  select * into strict h from ops_guard.health where job=j.jobid for update;
  -- Honor both the operator hold and the containment latch, even if someone
  -- enabled the job outside the recovery path. No direct cron catalog writes.
  if (h.operator_hold or h.paused_at is not null) and j.active then
   if j.username<>current_user then
    raise insufficient_privilege using message='Scheduler guard cannot enforce hold for this owner';
   end if;
   perform cron.alter_job(j.jobid,active=>false);
   if not exists(select from cron.job where jobid=j.jobid and not active) then
    raise exception 'Could not enforce scheduler hold';
   end if;
   insert into ops_guard.events(job,run,kind,failures,identical,fingerprint)
    values(j.jobid,h.cursor_id,'held_reactivation',h.failures,h.identical,h.fingerprint)
    on conflict do nothing;
  end if;
  for r in select runid,status,return_message,end_time,command from cron.job_run_details
    where jobid=j.jobid and runid>h.cursor_id and runid<=hi order by runid limit 256 loop
   exit when r.status not in ('succeeded','failed');
   h.cursor_id:=r.runid; h.last_result:=r.status; h.last_finish:=r.end_time;
   if r.status='failed' then
    sig:=md5(coalesce(r.command,'')||chr(10)||coalesce(r.return_message,''));
    h.failures:=h.failures+1;
    h.identical:=case when h.fingerprint=sig then h.identical+1 else 1 end;
    h.fingerprint:=sig;
    insert into ops_guard.events values(j.jobid,r.runid,
     case when h.failures=1 then 'failure' when h.identical=3 then 'escalate'
      when h.identical=2 then 'repeat' else 'failed_again' end,h.failures,h.identical,sig)
      on conflict do nothing;
   else
    if h.failures>0 then
     insert into ops_guard.events values(j.jobid,r.runid,'success_after_failure',h.failures,h.identical,h.fingerprint)
      on conflict do nothing;
    end if;
    h.failures:=0; h.identical:=0; h.fingerprint:=null;
   end if;
  end loop;
  h.fault:=null;
  -- Never trip on superseded work, changed commands, operator holds or a stale backlog.
  if h.identical>=5 and h.last_finish is not null and j.active
    and not h.operator_hold and h.paused_at is null
    and not exists(select from cron.job_run_details where jobid=j.jobid and runid>h.cursor_id)
    and exists(select from cron.job_run_details where runid=h.cursor_id and command=j.command)
    and exists(select from cron.job where jobid=j.jobid and active and command=j.command and username=j.username)
  then
   begin
    if j.username<>current_user then
     raise insufficient_privilege using message='Scheduler guard cannot contain this owner';
    end if;
    perform cron.alter_job(j.jobid,active=>false);
    if not exists(select from cron.job where jobid=j.jobid and not active and command=j.command and username=current_user)
     then raise exception 'Schedule changed during containment'; end if;
    insert into ops_guard.events values(j.jobid,h.cursor_id,'paused',h.failures,h.identical,h.fingerprint)
     on conflict do nothing;
    h.paused_at:=clock_timestamp();
   exception when others then
    -- Keep the observed failure events and retry only the failed actuator.
    h.fault:=sqlstate;
   end;
  end if;
  update ops_guard.health set label=j.jobname,cursor_id=h.cursor_id,seen=clock_timestamp(),
   failures=h.failures,identical=h.identical,fingerprint=h.fingerprint,last_result=h.last_result,
   last_finish=h.last_finish,paused_at=h.paused_at,fault=h.fault where job=j.jobid;
 exception when others then
  insert into ops_guard.health(job,label,cursor_id,seen,fault) values(j.jobid,j.jobname,floor_id,clock_timestamp(),sqlstate)
   on conflict(job) do update set fault=sqlstate,seen=clock_timestamp();
 end;
 end loop;
 update ops_guard.pulse set checked=clock_timestamp();
end$$;
revoke all on function ops_guard.inspect() from public,anon,authenticated,service_role;
revoke all on all tables in schema ops_guard from public,anon,authenticated,service_role;

-- Holds and governed resumption serialize with inspect(). Clearing a hold
-- records the operator decision and leaves the schedule disabled.
create or replace function ops_guard.set_operator_hold(p_job bigint,p_hold boolean)
returns void language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if p_hold is null then raise exception 'Hold decision is required'; end if;
 perform pg_advisory_xact_lock(hashtext('ops_guard.652'));
 if not exists(select from cron.job where jobid=p_job and username=current_user
  and database=current_database() and jobname is distinct from 'ops-652-watch') then
  raise exception 'Job is outside operator scope';
 end if;
 if not exists(select from ops_guard.health where job=p_job) then
  raise exception 'Inspect the job before changing its hold';
 end if;
 if p_hold then
  perform cron.alter_job(p_job,active=>false);
  if not exists(select from cron.job where jobid=p_job and not active) then
   raise exception 'Could not enforce operator hold';
  end if;
 end if;
 update ops_guard.health set operator_hold=p_hold where job=p_job;
end$$;

-- The caller reconciles prior effects independently and attests to the exact
-- incident and repaired command. The evidence reference is retained with resume.
create or replace function ops_guard.resume_reconciled(
 p_job bigint,p_pause_run bigint,p_command_sha256 text,
 p_disposition text,p_evidence_ref text
) returns void language plpgsql security invoker set search_path=pg_catalog as $$
declare h ops_guard.health; j record;
begin
 perform pg_advisory_xact_lock(hashtext('ops_guard.652'));
 select * into strict h from ops_guard.health where job=p_job for update;
 if h.operator_hold then raise exception 'Operator hold remains in force'; end if;
 if h.paused_at is null or p_pause_run is null or p_pause_run is distinct from (
  select max(run) from ops_guard.events where job=p_job and kind='paused'
 ) then raise exception 'Current containment incident required'; end if;
 if exists(select from cron.job_run_details where jobid=p_job and runid>h.cursor_id) then
  raise exception 'Inspect newer scheduler runs before resuming';
 end if;
 select command into strict j from cron.job where jobid=p_job
  and database=current_database() and username=current_user and not active
  and jobname is distinct from 'ops-652-watch';
 if p_command_sha256 is distinct from encode(sha256(convert_to(j.command,'UTF8')),'hex') then
  raise exception 'Reconciled command no longer matches';
 end if;
 insert into ops_guard.recoveries(job,pause_run,command_sha256,disposition,evidence_ref)
 values(p_job,p_pause_run,p_command_sha256,p_disposition,p_evidence_ref);
 perform cron.alter_job(p_job,active=>true);
 if not exists(select from cron.job where jobid=p_job and active and command=j.command
  and username=current_user) then raise exception 'Schedule changed during resume'; end if;
 update ops_guard.health set paused_at=null,failures=0,identical=0,
  fingerprint=null,fault=null where job=p_job;
 insert into ops_guard.events(job,run,kind,failures,identical,fingerprint)
  values(p_job,p_pause_run,'resumed',h.failures,h.identical,h.fingerprint);
end$$;

revoke all on function ops_guard.set_operator_hold(bigint,boolean),
 ops_guard.resume_reconciled(bigint,bigint,text,text,text)
 from public,anon,authenticated,service_role;
