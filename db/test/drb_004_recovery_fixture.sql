-- Run only on a disposable database. The transaction replaces the slot clock and rolls back.
begin;
insert into comind_pm.pm_projects(project_key,name) values ('COMIND','Isolated DRB') on conflict do nothing;
insert into comind_drb_test.runbook_binding(volume_id) values ('synthetic-runbook');
create or replace function public.comind_runbook_lifecycle_due_at(observed_at timestamptz)
returns timestamptz language sql stable set search_path = pg_catalog as $$
  select current_setting('drb_fixture.slot')::timestamptz
$$;

do $$
declare
  active_slot timestamptz := date_trunc('second', clock_timestamp()) - interval '15 minutes';
  failed jsonb;
  recovered jsonb;
  primary_event uuid;
  view jsonb;
begin
  perform set_config('drb_fixture.slot', active_slot::text, true);
  if exists(select from comind_drb_test.recovery_due()) then raise exception 'Recovery started by default'; end if;
  update comind_drb_test.recovery_control set enabled = true;
  if (select due_at from comind_drb_test.recovery_due()) is distinct from active_slot then raise exception 'Expected active slot'; end if;
  if comind_drb_test.recovery_check(active_slot - interval '7 days')->>'outcome' <> 'inactive' then raise exception 'Stale slot admitted'; end if;
  if comind_drb_test.recovery_check(active_slot)->>'outcome' <> 'measure' then raise exception 'Missing primary did not permit recovery'; end if;
  failed := comind_drb_test.recovery_check(active_slot,'invalid',null);
  if failed->>'outcome' <> 'measurement_failed' or failed is distinct from comind_drb_test.recovery_check(active_slot,'unavailable',null)
  then raise exception 'Failed measurement lost or duplicated'; end if;
  recovered := comind_drb_test.recovery_check(active_slot,'review',350000);
  if recovered->>'outcome' <> 'recovered' or recovered->>'receiptId' is distinct from
    comind_drb_test.recovery_check(active_slot,'review',350000)->>'receiptId'
  then raise exception 'Recovery failed or replay changed the ID'; end if;
  view := comind_drb_test.console_status();
  if view->'recovery'->'receipt'->>'id' is distinct from recovered->>'receiptId'
    or view->'recovery'->'failure'->>'id' is distinct from failed->>'receiptId'
    or view->>'scheduled_receipt_id' is not null
  then raise exception 'Console provenance mismatch'; end if;
  if (select count(*) from comind_pm.pm_events where actor = 'DRB-004-RECOVERY') <> 2 then raise exception 'Unexpected recovery rows'; end if;

  active_slot := active_slot + interval '1 minute';
  perform set_config('drb_fixture.slot', active_slot::text, true);
  select id into primary_event from comind_drb_test.record_scheduler_receipt(jsonb_build_object(
    'volumeId','synthetic-runbook','scheduledFor',to_char(active_slot at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'checkedAt',clock_timestamp(),'size','review','rollover','blocked','policyVersion',1,
    'retention', jsonb_build_object('status','not_provided'),'evidence',null,'blockers','[]'::jsonb,'approximateUtf16Units',350000));
  if primary_event is null or (comind_drb_test.recovery_check(active_slot,'review',350000)->>'receiptId')::uuid is distinct from primary_event
  then raise exception 'Primary overlap did not suppress recovery'; end if;

  update comind_drb_test.recovery_control set enabled = false;
  if comind_drb_test.recovery_check(active_slot)->>'outcome' <> 'inactive' then raise exception 'Disabled recovery admitted'; end if;
  update comind_drb_test.recovery_control set enabled = true;
  perform set_config('drb_fixture.slot', (clock_timestamp() - interval '32 minutes')::text, true);
  if exists(select from comind_drb_test.recovery_due()) then raise exception 'Expired slot admitted'; end if;
end
$$;
rollback;
