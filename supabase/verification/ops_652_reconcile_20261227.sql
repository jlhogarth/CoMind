-- OPS-CRON-001, canonical Supabase Test only. Reconcile the exact December 27
-- restart residue. The scheduler ledger and job configuration are read-only.
-- The DO statement is atomic. The next scheduled watchdog tick owns catch-up.
do $repair$
declare
  expected record;
  previous ops_guard.health;
  existing_receipts integer;
begin
  perform set_config('lock_timeout', '2s', true);
  perform set_config('statement_timeout', '10s', true);
  if not pg_try_advisory_xact_lock(hashtext('ops_guard.652')) then
    raise exception 'Watchdog is inspecting now. Reconcile before retrying.';
  end if;

  if not exists (
    select from cron.job
    where jobid = 15 and jobname = 'ops-652-watch' and active
      and database = current_database() and username = current_user
      and command = 'select ops_guard.inspect()'
  ) or not exists (
    select from pg_proc
    where oid = 'ops_guard.inspect()'::regprocedure
      and md5(prosrc) = 'cbb7674c83785cd13274f5c0cb8c060b'
  ) then
    raise exception 'Unexpected canonical Test watchdog baseline';
  end if;

  for expected in
    select * from (values
      (2, 424997, 425007, 425017),
      (3, 424999, 425010, 425019),
      (7, 424992, 425002, 425027),
      (8, 424993, 425003, 425013),
      (9, 425000, 425011, 425020),
      (10, 425001, 425012, 425021),
      (11, 424994, 425004, 425014),
      (14, 424995, 425005, 425015),
      (20, 424996, 425006, 425016),
      (24, 424998, 425009, 425018)
    ) as target(job_id, old_cursor, orphan_run, successor_run)
  loop
    select * into strict previous from ops_guard.health
    where job = expected.job_id for update;

    select count(*) into existing_receipts from ops_guard.events
    where job = expected.job_id and run = expected.orphan_run
      and kind = 'orphaned_connection_reconciled';
    if existing_receipts = 1 and previous.cursor_id >= expected.orphan_run then
      continue;
    end if;

    if existing_receipts <> 0
      or previous.cursor_id <> expected.old_cursor
      or previous.paused_at is not null or previous.fault is not null
      or not exists (
        select from cron.job
        where jobid = expected.job_id and jobname = previous.label and active
          and database = current_database() and username = current_user
      )
      or expected.orphan_run is distinct from (
        select min(runid) from cron.job_run_details
        where jobid = expected.job_id and runid > expected.old_cursor
          and runid <= expected.orphan_run
      )
      or not exists (
        select from cron.job_run_details
        where jobid = expected.job_id and runid = expected.orphan_run
          and status = 'connecting' and job_pid is null and start_time is null
          and end_time is null and return_message is null
      )
      or not exists (
        select from cron.job_run_details
        where jobid = expected.job_id and runid = expected.successor_run
          and status in ('succeeded', 'failed') and end_time is not null
          and start_time >= '2026-12-27 18:56:32.052758+00'::timestamptz
          and start_time < '2026-12-27 19:00:00+00'::timestamptz
      )
      or 5 <> (
        select count(*) from (
          select status from cron.job_run_details
          where jobid = expected.job_id and end_time is not null
          order by runid desc limit 5
        ) recent where status = 'succeeded'
      )
    then
      raise exception 'Unexpected reconciliation state for job %', expected.job_id;
    end if;

    -- Retain the previous failure evidence. An unknown outcome breaks the
    -- identical-failure streak without being classified as a failure or success.
    insert into ops_guard.events(job, run, kind, failures, identical, fingerprint)
    values (expected.job_id, expected.orphan_run, 'orphaned_connection_reconciled',
      previous.failures, previous.identical, previous.fingerprint);
    update ops_guard.health
    set cursor_id = expected.orphan_run, failures = 0, identical = 0, fingerprint = null
    where job = expected.job_id;
  end loop;
end
$repair$;
