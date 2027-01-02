-- One row per UTC hour. Scheduler success alone is not job completion.
with hours as (
 select generate_series(date_trunc('hour',now())-interval '23 hours',date_trunc('hour',now()),interval '1 hour') h
), ticks as (
 select d.* from cron.job_run_details d join cron.job j using(jobid)
 where j.jobname='agcol004-continuity' and d.start_time>=(select min(h) from hours)
)
select h at time zone 'UTC' as hour_utc,
 count(distinct runid) filter(where status='succeeded') as successful_ticks,
 count(distinct runid) filter(where status='failed') as failed_ticks,
 count(distinct o.task_id) as committed_outputs,
 count(distinct o.task_id) filter(where g.revoked_at is not null and o.epoch=l.fencing_epoch and l.state='completed'
 and o.digest=encode(sha256(convert_to(o.body,'UTF8')),'hex')) as verified_outputs
from hours left join ticks j on j.start_time>=h and j.start_time<h+interval '1 hour'
left join agcol004.private_output o on o.created_at between j.start_time and j.end_time
 and exists(select from comind.cm_task t where t.task_id=o.task_id and (t.title like 'WF643-C / %'
 or t.title like 'WF643-D_ / %' or t.title in ('Continuity / private contract','Continuity / lease receipt','Continuity / role check')))
left join comind.cm_foundry_work_lease l on l.task_id=o.task_id
left join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id
group by h order by h desc;
