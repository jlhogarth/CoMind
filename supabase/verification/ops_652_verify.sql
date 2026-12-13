-- Read-only verification after both #652 migrations. Test project only.
do $$
begin
 if not exists(select from ops_guard.pulse where checked>now()-interval '60 seconds')
 or not exists(select from cron.job where jobname='ops-652-watch' and active)
 or exists(select from cron.job j left join ops_guard.health h on j.jobid=h.job
 where j.database=current_database() and j.jobname is distinct from 'ops-652-watch'
 and (h.job is null or h.fault is not null or h.seen<now()-interval '60 seconds'))
 then raise exception 'Missing or stale Test coverage'; end if;
 if exists(select from ops_guard.events where kind='paused' and identical<5)
 or exists(select from ops_guard.events where kind='escalate' and failures<>3)
 then raise exception 'Invalid threshold'; end if;
 if has_function_privilege('authenticated','ops_guard.inspect()','EXECUTE')
 or has_function_privilege('anon','ops_guard.inspect()','EXECUTE')
 then raise exception 'Unexpected access'; end if;
end$$;
select jobid,jobname,active,failures,identical,last_result,last_finish,fault
from cron.job left join ops_guard.health on jobid=job order by jobid;
