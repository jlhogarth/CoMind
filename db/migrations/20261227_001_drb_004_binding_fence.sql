-- Test only. Apply with both schedulers held and recovery_control disabled.
begin;
set local lock_timeout = '5s';
do $$
begin
  -- Verified PR #663 / hosted Test baseline. Stop rather than wrap an unknown implementation.
  if md5(pg_get_functiondef('comind_drb_test.record_scheduler_receipt(jsonb)'::regprocedure)) <> '99d31484871b1c33a24131ff5e3229ad'
    or md5(pg_get_functiondef('comind_drb_test.scheduler_receipt(text,timestamptz)'::regprocedure)) <> '5dc1c582654909759b0f3c62ea7ec108'
    or md5(pg_get_functiondef('comind_drb_test.recovery_check(timestamptz,text,bigint)'::regprocedure)) <> '9e7878c07c9e898d4f102109dfddcf10'
    or md5(pg_get_functiondef('comind_drb_test.recovery_due()'::regprocedure)) <> 'f53b4e3fc92d8d1ea2910a30ba216392'
    or md5(pg_get_functiondef('comind_drb_test.console_status()'::regprocedure)) <> 'fc33b2a66350802fbc7a31f478076dac'
  then raise exception 'DRB-004 baseline differs; reconcile owning lane before installing'; end if;
  if exists(select 1 from comind_drb_test.recovery_control where enabled) then
    raise exception 'Hold DRB recovery before installing the binding fence';
  end if;
end $$;
alter table comind_drb_test.runbook_binding
  add column if not exists generation bigint not null default 1,
  add column if not exists monitor_ready boolean not null default false;
create or replace function comind_drb_test.bump_binding_generation()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if new.volume_id is distinct from old.volume_id and (old.monitor_ready or new.monitor_ready) then
    raise exception 'Hold the RunBook monitor before rotating its document';
  end if;
  if new.volume_id is distinct from old.volume_id or new.monitor_ready is distinct from old.monitor_ready then
    new.generation := old.generation + 1;
  elsif new.generation is distinct from old.generation then
    raise exception 'RunBook generation is managed by binding transition';
  end if;
  return new;
end
$$;
drop trigger if exists drb_binding_generation on comind_drb_test.runbook_binding;
create trigger drb_binding_generation before update on comind_drb_test.runbook_binding
for each row execute function comind_drb_test.bump_binding_generation();

-- Only the existing primary login can discover the current document and database clock.
create or replace function comind_drb_test.scheduler_binding()
returns table(volume_id text, generation text, monitor_ready boolean, due_at timestamptz)
language sql stable security definer set search_path = pg_catalog as $$
  select b.volume_id, b.generation::text, b.monitor_ready, public.comind_runbook_lifecycle_due_at(now())
  from comind_drb_test.runbook_binding b
$$;

-- Lock the singleton through the existing receipt transaction. No direct evidence-table grants.
create or replace function comind_drb_test.record_bound_scheduler_receipt(observation jsonb, expected_generation bigint)
returns table(id uuid, details jsonb)
language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform 1 from comind_drb_test.runbook_binding b
    where b.volume_id = observation->>'volumeId' and b.generation = expected_generation and b.monitor_ready
    for share;
  if not found then raise exception 'RunBook binding changed or not ready' using errcode = '22023'; end if;
  return query select r.id, r.details from comind_drb_test.record_scheduler_receipt(observation) r;
end
$$;

create or replace function comind_drb_test.recovery_due_bound()
returns table(volume_id text, generation text, due_at timestamptz)
language sql volatile security definer set search_path = pg_catalog as $$
  select d.volume_id, b.generation::text, d.due_at
  from comind_drb_test.recovery_due() d join comind_drb_test.runbook_binding b on b.volume_id = d.volume_id
  where b.monitor_ready
$$;

create or replace function comind_drb_test.recovery_check_bound(
  wanted_volume text, expected_generation bigint, wanted_slot timestamptz, measurement text default null, units bigint default null
)
returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
begin
  perform 1 from comind_drb_test.runbook_binding b
    where b.volume_id = wanted_volume and b.generation = expected_generation and b.monitor_ready
    for share;
  if not found then return jsonb_build_object('outcome', 'inactive'); end if;
  return comind_drb_test.recovery_check(wanted_slot, measurement, units);
end
$$;

revoke all on function comind_drb_test.bump_binding_generation(),
  comind_drb_test.scheduler_binding(),
  comind_drb_test.record_bound_scheduler_receipt(jsonb,bigint),
  comind_drb_test.recovery_due_bound(),
  comind_drb_test.recovery_check_bound(text,bigint,timestamptz,text,bigint)
  from public, anon, authenticated;
-- Retire unfenced write entrypoints for the two runtime logins only.
revoke execute on function comind_drb_test.record_scheduler_receipt(jsonb) from comind_runbook_scheduler_login;
revoke execute on function comind_drb_test.recovery_check(timestamptz,text,bigint) from comind_runbook_recovery_login;
grant execute on function comind_drb_test.scheduler_binding(),
  comind_drb_test.record_bound_scheduler_receipt(jsonb,bigint) to comind_runbook_scheduler_login;
grant execute on function comind_drb_test.recovery_due_bound(),
  comind_drb_test.recovery_check_bound(text,bigint,timestamptz,text,bigint) to comind_runbook_recovery_login;
commit;
