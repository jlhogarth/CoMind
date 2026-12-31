select p.checked, clock_timestamp()-p.checked as age,
 count(*) filter(where h.fault is not null) as faults,
 count(*) filter(where h.empty_through>h.cursor_id) as idle_ranges,
 max((select max(runid) from cron.job_run_details)-greatest(h.cursor_id,h.empty_through)) as widest_range
from ops_guard.pulse p cross join ops_guard.health h join cron.job j on j.jobid=h.job
group by p.checked;
select calls,shared_blks_hit,shared_blks_read,total_exec_time,wal_bytes
from pg_stat_statements where query='select ops_guard.inspect()';
