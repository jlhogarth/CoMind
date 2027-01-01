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
     case when h.failures=1 then 'failure' when h.failures=3 then 'escalate'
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
  -- Never trip on superseded work, changed commands, operator holds or a stale backlog.
  if h.identical>=5 and h.last_finish is not null and j.active and j.username=current_user
    and not exists(select from cron.job_run_details where jobid=j.jobid and runid>h.cursor_id)
    and exists(select from cron.job_run_details where runid=h.cursor_id and command=j.command)
    and exists(select from cron.job where jobid=j.jobid and active and command=j.command and username=current_user)
  then
   perform cron.alter_job(j.jobid,active=>false);
   if not exists(select from cron.job where jobid=j.jobid and not active and command=j.command and username=current_user)
    then raise exception 'Schedule changed during containment'; end if;
   h.paused_at:=clock_timestamp();
   insert into ops_guard.events values(j.jobid,h.cursor_id,'paused',h.failures,h.identical,h.fingerprint)
    on conflict do nothing;
  end if;
  update ops_guard.health set label=j.jobname,cursor_id=h.cursor_id,seen=clock_timestamp(),
   failures=h.failures,identical=h.identical,fingerprint=h.fingerprint,last_result=h.last_result,
   last_finish=h.last_finish,paused_at=h.paused_at,fault=null where job=j.jobid;
 exception when others then
  insert into ops_guard.health(job,label,cursor_id,seen,fault) values(j.jobid,j.jobname,floor_id,clock_timestamp(),sqlstate)
   on conflict(job) do update set fault=sqlstate,seen=clock_timestamp();
 end;
 end loop;
 update ops_guard.pulse set checked=clock_timestamp();
end$$;
revoke all on function ops_guard.inspect() from public,anon,authenticated,service_role;
revoke all on all tables in schema ops_guard from public,anon,authenticated,service_role;
