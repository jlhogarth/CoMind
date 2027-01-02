-- Independent bounded Test observer. No claims, approvals, grant changes or inbox contents.
create table agcol004.availability (
 slot timestamptz primary key, observed timestamptz not null default clock_timestamp(),
 run_id bigint, successful int not null, failures int not null, roles_ok int not null,
 outputs int not null, verified int not null
);
revoke all on agcol004.availability from public,anon,authenticated,service_role;
create procedure agcol004.observe_day(first_slot timestamptz)
language plpgsql security invoker set search_path=pg_catalog as $$
declare
 m timestamptz:=date_trunc('minute',clock_timestamp())-interval '1 minute';
 j bigint; a record; n int:=0;
begin
 if m<first_slot or not pg_try_advisory_xact_lock(643,2424) then return; end if;
 select jobid into strict j from cron.job where jobname='agcol004-day-observer';
 if m<first_slot+interval '24 hours' then
  for a in select principal from agcol004.duty_matrix order by profile_id loop
   begin
    execute format('set local role %I',a.principal);
    perform 1 from agcol004.read_inbox() limit 1;
    perform 1 from agcol004.read_feedback() limit 1;
    reset role;
    n:=n+1;
   exception when others then reset role;
   end;
  end loop;
  insert into agcol004.availability(slot,run_id,successful,failures,roles_ok,outputs,verified)
  select m,max(r.runid),count(*) filter(where r.status='succeeded'),count(*) filter(where r.status is distinct from 'succeeded'),n,
   (select count(*) from agcol004.private_output o where o.created_at>=m and o.created_at<m+interval '1 minute'),
   (select count(*) from agcol004.private_output o join comind.cm_foundry_work_lease l using(task_id)
     join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id
     where o.created_at>=m and o.created_at<m+interval '1 minute' and l.state='completed' and l.fencing_epoch=o.epoch
     and g.revoked_at is not null and o.digest=encode(sha256(convert_to(o.body,'UTF8')),'hex'))
  from cron.job_run_details r join cron.job c using(jobid)
  where c.jobname='agcol004-continuity' and r.start_time>=m and r.start_time<m+interval '1 minute'
  on conflict(slot) do nothing;
 end if;
 if m>=first_slot+interval '1439 minutes' then perform cron.alter_job(j,active:=false); end if;
end $$;
revoke all on procedure agcol004.observe_day(timestamptz) from public,anon,authenticated,service_role;
select cron.schedule('agcol004-day-observer','* * * * *',
 format('call agcol004.observe_day(%L)',date_trunc('minute',clock_timestamp())));
