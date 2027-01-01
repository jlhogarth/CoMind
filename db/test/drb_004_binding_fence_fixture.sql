-- Isolated fixture, no provider access. The test clock and records roll back.
begin;
insert into comind_pm.pm_projects(project_key,name) values ('COMIND','Isolated DRB') on conflict do nothing;
insert into comind_drb_test.runbook_binding(volume_id) values ('synthetic-first');
create or replace function public.comind_runbook_lifecycle_due_at(observed_at timestamptz)
returns timestamptz language sql stable set search_path = pg_catalog as $$
  select current_setting('drb_fixture.slot')::timestamptz
$$;
do $$
declare
  slot timestamptz := date_trunc('second',clock_timestamp()) - interval '15 minutes';
  obs jsonb;
  old_id uuid;
  new_id uuid;
  recovery_id uuid;
  original_count bigint;
begin
  perform set_config('drb_fixture.slot', slot::text,true);
  if (select monitor_ready from comind_drb_test.scheduler_binding()) then raise exception 'Binding default not held'; end if;
  obs := jsonb_build_object('volumeId','synthetic-first','scheduledFor',to_char(slot at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'checkedAt',clock_timestamp(),'size','review','rollover','blocked','policyVersion',1,'retention',jsonb_build_object('status','not_provided'),
    'evidence',null,'blockers','[]'::jsonb,'approximateUtf16Units',350000);
  begin
    perform comind_drb_test.record_bound_scheduler_receipt(obs,1);
    raise exception 'Held primary wrote receipt';
  exception when sqlstate '22023' then null; end;
  update comind_drb_test.runbook_binding set monitor_ready=true;
  select id into strict old_id from comind_drb_test.record_bound_scheduler_receipt(obs,2);
  if old_id is distinct from (select id from comind_drb_test.record_bound_scheduler_receipt(obs,2)) then raise exception 'Primary replay differs'; end if;
  begin
    update comind_drb_test.runbook_binding set volume_id='synthetic-second';
    raise exception 'Active binding permitted rollover';
  exception when raise_exception then
    if sqlerrm <> 'Hold the RunBook monitor before rotating its document' then raise; end if;
  end;
  update comind_drb_test.recovery_control set enabled=true;
  if (select generation from comind_drb_test.recovery_due_bound()) <> '2' then raise exception 'Recovery generation missing'; end if;
  if comind_drb_test.recovery_check_bound('synthetic-first',2,slot)->>'outcome' <> 'primary_present' then raise exception 'Primary suppression failed'; end if;
  update comind_drb_test.runbook_binding set monitor_ready=false where generation=2;
  update comind_drb_test.runbook_binding set volume_id='synthetic-second' where generation=3;
  if exists(select from comind_drb_test.recovery_due_bound()) then raise exception 'Held recovery admitted'; end if;
  update comind_drb_test.runbook_binding set monitor_ready=true where generation=4;
  select count(*) into original_count from comind_pm.pm_events;
  if comind_drb_test.recovery_check_bound('synthetic-first',2,slot,'review',350000)->>'outcome' <> 'inactive'
    or comind_drb_test.recovery_check_bound('synthetic-second',2,slot,'review',350000)->>'outcome' <> 'inactive' then
    raise exception 'Stale measurement admitted'; end if;
  begin
    perform comind_drb_test.record_bound_scheduler_receipt(obs,2);
    raise exception 'Stale primary wrote';
  exception when sqlstate '22023' then null; end;
  if (select count(*) from comind_pm.pm_events) <> original_count then raise exception 'Stale write changed history'; end if;
  obs := jsonb_set(obs,'{volumeId}','"synthetic-second"');
  select id into strict new_id from comind_drb_test.record_bound_scheduler_receipt(obs,5);
  if old_id = new_id or not exists(select from comind_pm.pm_events where id=old_id and details->>'volumeId'='synthetic-first')
    then raise exception 'Historical receipt not preserved'; end if;
  -- Different slot: recover only current volume, with idempotent replay.
  slot := slot + interval '1 minute';
  perform set_config('drb_fixture.slot',slot::text,true);
  if comind_drb_test.recovery_check_bound('synthetic-second',5,slot)->>'outcome' <> 'measure' then raise exception 'Recovery not admitted'; end if;
  recovery_id := (comind_drb_test.recovery_check_bound('synthetic-second',5,slot,'below_review',100)->>'receiptId')::uuid;
  if recovery_id is null or recovery_id is distinct from
    (comind_drb_test.recovery_check_bound('synthetic-second',5,slot,'below_review',100)->>'receiptId')::uuid
    then raise exception 'Recovery replay mismatch'; end if;
  -- Disable and resume without changing the document: old generations still fail.
  update comind_drb_test.runbook_binding set monitor_ready=false;
  update comind_drb_test.runbook_binding set monitor_ready=true;
  if comind_drb_test.recovery_check_bound('synthetic-second',5,slot,'review',350000)->>'outcome' <> 'inactive'
    then raise exception 'Old generation survived rollback hold'; end if;
end $$;
rollback;
