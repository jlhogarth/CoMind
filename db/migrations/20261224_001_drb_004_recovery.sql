begin;

do $$
begin
  if not exists (select from pg_roles where rolname = 'comind_runbook_recovery_login') then
    create role comind_runbook_recovery_login nologin noinherit;
  end if;
end
$$;

create table if not exists comind_drb_test.recovery_control (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into comind_drb_test.recovery_control (singleton) values (true) on conflict do nothing;
alter table comind_drb_test.recovery_control enable row level security;
revoke all on table comind_drb_test.recovery_control from public, anon, authenticated;

-- Called only through the scoped functions below or by the protected Console projection.
create or replace function comind_drb_test.recovery_receipts(wanted_volume text, wanted_slot timestamptz)
returns jsonb
language sql stable
set search_path = pg_catalog
as $$
  select coalesce(jsonb_object_agg(
    case when starts_with(e.source_ref, 'drb-004:recovery-failed:') then 'failure' else 'receipt' end,
    jsonb_build_object('id', e.id, 'observed_at', e.occurred_at, 'size', e.details->'size')
  ), '{}'::jsonb)
  from comind_pm.pm_events e join comind_pm.pm_projects p on p.id = e.project_id
  where p.project_key = 'COMIND' and e.source_system = 'supabase'
    and e.actor = 'DRB-004-RECOVERY' and e.event_type = 'verification'
    and e.source_ref in (
      'drb-004:recovery:' || wanted_volume || ':' || to_char(wanted_slot at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'drb-004:recovery-failed:' || wanted_volume || ':' || to_char(wanted_slot at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
$$;

create or replace function comind_drb_test.recovery_due()
returns table(volume_id text, due_at timestamptz)
language sql volatile security definer
set search_path = pg_catalog
as $$
  with clock as materialized (select clock_timestamp() as observed),
    slot as (select observed, public.comind_runbook_lifecycle_due_at(observed) as due from clock)
  select b.volume_id, s.due
    from comind_drb_test.runbook_binding b
    cross join comind_drb_test.recovery_control c
    cross join slot s
   where c.enabled and s.observed >= s.due + interval '12 minutes'
     and s.observed < s.due + interval '30 minutes'
$$;

create or replace function comind_drb_test.recovery_check(
  wanted_slot timestamptz, measurement text default null, units bigint default null
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  bound_volume text;
  due_text text := to_char(wanted_slot at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  primary_id uuid;
  primary_count integer;
  primary_valid boolean;
  receipts jsonb;
  checked_at timestamptz;
  receipt_kind text;
  source_ref text;
  receipt_id uuid;
begin
  select d.volume_id into bound_volume from comind_drb_test.recovery_due() d where d.due_at = wanted_slot;
  if not found then return jsonb_build_object('outcome', 'inactive'); end if;

  -- The primary writer acquires exactly this transaction lock before inserting its receipt.
  perform pg_advisory_xact_lock(hashtextextended('COMIND:supabase:drb-004:scheduled:' || bound_volume || ':' || due_text, 0));
  perform 1 from comind_drb_test.recovery_control where enabled for share;
  if not found then return jsonb_build_object('outcome', 'inactive'); end if;
  checked_at := clock_timestamp();
  if checked_at >= wanted_slot + interval '30 minutes' then
    return jsonb_build_object('outcome', 'inactive');
  end if;

  receipts := comind_drb_test.recovery_receipts(bound_volume, wanted_slot);
  if receipts ? 'receipt' then
    return jsonb_build_object('outcome', 'replayed', 'receiptId', receipts->'receipt'->'id');
  end if;

  select count(*), bool_or(coalesce(r.details->>'size' in ('below_review','review','escalation')
                      and (r.details->>'checkedAt')::timestamptz < wanted_slot + interval '30 minutes', false))
    into primary_count, primary_valid
    from comind_drb_test.scheduler_receipt(bound_volume, wanted_slot) r;
  if primary_count > 1 then raise exception 'Conflicting primary RunBook receipts'; end if;
  if primary_valid then
    select r.id into strict primary_id from comind_drb_test.scheduler_receipt(bound_volume, wanted_slot) r;
    return jsonb_build_object('outcome', 'primary_present', 'receiptId', primary_id);
  end if;

  if measurement is null and units is null then return jsonb_build_object('outcome', 'measure'); end if;
  if measurement is null or measurement not in ('below_review','review','escalation','unavailable','invalid')
      or (measurement in ('unavailable','invalid') and units is not null)
      or (measurement in ('below_review','review','escalation') and (units is null or units < 0 or units > 9007199254740991))
  then
    raise exception 'Invalid RunBook recovery measurement' using errcode = '22023';
  end if;

  receipt_kind := case when measurement in ('unavailable','invalid') then 'failure' else 'receipt' end;
  if receipts ? receipt_kind then
    return jsonb_build_object('outcome', 'measurement_failed', 'receiptId', receipts->receipt_kind->'id');
  end if;
  source_ref := case when receipt_kind = 'failure' then 'drb-004:recovery-failed:' else 'drb-004:recovery:' end
    || bound_volume || ':' || due_text;
  receipt_id := comind_pm.record_runbook_event(
    'COMIND', 'verification', 'DRB-004-RECOVERY', 'Cloud Run Test RunBook recovery measurement', null,
    'system', 'Size=' || measurement || '; rollover=blocked',
    case when receipt_kind = 'failure' then 'fail' else 'blocked' end,
    null, null, null, 'supabase', source_ref, jsonb_build_object(
      'volumeId', bound_volume, 'scheduledFor', due_text, 'checkedAt', checked_at,
      'policyVersion', 1, 'approximateUtf16Units', units, 'size', measurement, 'rollover', 'blocked'
    ), '[]'::jsonb, checked_at, false
  );
  return jsonb_build_object('outcome', case when receipt_kind = 'failure' then 'measurement_failed' else 'recovered' end,
                            'receiptId', receipt_id);
end
$$;

create or replace function comind_drb_test.console_status()
returns jsonb
language sql stable security definer
set search_path = pg_catalog
as $$
  select s.status || jsonb_build_object('recovery', comind_drb_test.recovery_receipts(
    b.volume_id, (s.status->>'due_at')::timestamptz))
  from comind_drb_test.runbook_binding b
  cross join lateral (select public.comind_runbook_lifecycle_status(b.volume_id) as status) s
$$;

revoke all on function comind_drb_test.recovery_receipts(text,timestamptz),
  comind_drb_test.recovery_due(), comind_drb_test.recovery_check(timestamptz,text,bigint)
  from public, anon, authenticated;
grant usage on schema comind_drb_test to comind_runbook_recovery_login;
grant execute on function comind_drb_test.recovery_due(), comind_drb_test.recovery_check(timestamptz,text,bigint)
  to comind_runbook_recovery_login;

commit;
