-- Canonical Test only. A durable warning for a live watchdog with a stalled
-- per-job ledger cursor. Attaching to pulse keeps either inspector version.
set local lock_timeout = '2s';
do $scope$
begin
  if current_database() <> 'postgres' or not exists (
    select from cron.job where jobname = 'ops-652-watch'
      and database = current_database() and username = current_user
      and command = 'select ops_guard.inspect()'
  ) or not exists (
    select from cron.job where jobname = 'agcol004-private-draft-delivery'
  ) or not exists (
    select from cron.job where jobname = 'foundry648-test-rehearsal'
  ) then
    raise exception 'Unexpected OPS-652 Test scheduler inventory';
  end if;
end
$scope$;

create or replace function ops_guard.detect_stalled_cursor()
returns trigger language plpgsql security invoker set search_path = pg_catalog
as $detector$
begin
  -- Check the primary-key tail once per minute using the existing pulse.
  -- An active or slow run alone is insufficient: require a later completed
  -- run for the same job to have been visible for at least one minute.
  if new.checked is null or date_trunc('minute', new.checked, 'UTC')
      is not distinct from date_trunc('minute', old.checked, 'UTC') then
    return new;
  end if;

  with recent as materialized (
    select jobid, runid, status, end_time
    from cron.job_run_details
    order by runid desc limit 512
  ), successors as (
    select jobid, max(runid) as completed_run
    from recent
    where status in ('succeeded', 'failed')
      and end_time <= new.checked - interval '60 seconds'
    group by jobid
  )
  insert into ops_guard.events(job, run, kind, failures, identical, fingerprint)
  select h.job, pending.runid, 'cursor_stalled', 0, 0, null
  from successors s
  join ops_guard.health h on h.job = s.jobid and h.cursor_id < s.completed_run
  join cron.job j on j.jobid = h.job and j.active
    and j.database = current_database() and j.jobname <> 'ops-652-watch'
  cross join lateral (
    select r.runid, r.status from cron.job_run_details r
    where r.jobid = h.job and r.runid > h.cursor_id
      and r.runid <= s.completed_run
    order by r.runid limit 1
  ) pending
  where h.paused_at is null and pending.status not in ('succeeded', 'failed')
  on conflict (job, run, kind) do nothing;
  return new;
end
$detector$;

revoke all on function ops_guard.detect_stalled_cursor()
  from public, anon, authenticated, service_role;
create or replace trigger detect_stalled_cursor
after update of checked on ops_guard.pulse
for each row execute function ops_guard.detect_stalled_cursor();
