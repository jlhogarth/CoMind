begin;

create schema if not exists comind_drb_write_test;
revoke all on schema comind_drb_write_test from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'comind_runbook_write_test') then
    create role comind_runbook_write_test nologin noinherit;
  end if;
end
$$;

create table if not exists comind_drb_write_test.operations (
  operation_id text primary key check (operation_id ~ '^[A-Za-z0-9_-]{1,96}$'),
  owner_ref text not null check (owner_ref ~ '^[A-Za-z0-9][A-Za-z0-9:._/-]{0,255}$'),
  payload_ref text not null check (payload_ref ~ '^[A-Za-z0-9][A-Za-z0-9:._/-]{0,255}$'),
  payload_digest text not null check (payload_digest ~ '^[a-f0-9]{64}$'),
  volume_id text not null check (volume_id ~ '^[A-Za-z0-9_-]{1,160}$'),
  tab_id text not null check (tab_id ~ '^[A-Za-z0-9_.-]{1,160}$'),
  state text not null check (state in ('pending', 'refused', 'uncertain', 'resolved')),
  attempts integer not null default 0 check (attempts between 0 and 2),
  reason text,
  provider_status integer check (provider_status between 100 and 599),
  first_failure text,
  resolved_volume_id text check (resolved_volume_id ~ '^[A-Za-z0-9_-]{1,160}$'),
  resolved_tab_id text check (resolved_tab_id ~ '^[A-Za-z0-9_.-]{1,160}$'),
  opened_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((resolved_volume_id is null) = (resolved_tab_id is null)),
  check (resolved_volume_id is null or state = 'resolved')
);

-- Additive and rerunnable; existing incident rows retain their original history.
alter table comind_drb_write_test.operations
  add column if not exists first_conflict jsonb,
  add column if not exists last_observation jsonb,
  add column if not exists conflict_history jsonb not null default '[]'::jsonb;

create or replace function comind_drb_write_test.preserve_operation()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
  if tg_op = 'DELETE' then
    if old.first_failure is not null or old.state <> 'pending' then
      raise exception 'RunBook failure history cannot be deleted';
    end if;
    return old;
  end if;
  if old.state = 'resolved'
    or row(new.operation_id, new.owner_ref, new.payload_ref, new.payload_digest, new.volume_id, new.tab_id, new.opened_at)
       is distinct from row(old.operation_id, old.owner_ref, old.payload_ref, old.payload_digest, old.volume_id, old.tab_id, old.opened_at)
    or (old.first_failure is not null and new.first_failure is distinct from old.first_failure)
    or (old.first_conflict is not null and new.first_conflict is distinct from old.first_conflict)
    or jsonb_typeof(new.conflict_history) <> 'array'
    or not (new.conflict_history @> old.conflict_history)
    or new.attempts not between old.attempts and old.attempts + 1 then
    raise exception 'RunBook operation history cannot be rewritten';
  end if;
  return new;
end
$$;
revoke all on function comind_drb_write_test.preserve_operation() from public, anon, authenticated;
drop trigger if exists preserve_operation on comind_drb_write_test.operations;
create trigger preserve_operation before update or delete on comind_drb_write_test.operations
  for each row execute function comind_drb_write_test.preserve_operation();

-- The writer gets a boolean admission check, not access to the private binding table.
-- Older bindings have no readiness flag and therefore remain held until #555 is cut over.
create or replace function comind_drb_write_test.lock_ready_volume(wanted_volume text)
returns boolean language sql security definer set search_path = pg_catalog as $$
  select coalesce((select true from comind_drb_test.runbook_binding b
    where b.singleton and b.volume_id = wanted_volume and to_jsonb(b)->>'monitor_ready' = 'true'
    for share), false)
$$;
revoke all on function comind_drb_write_test.lock_ready_volume(text) from public, anon, authenticated;
grant execute on function comind_drb_write_test.lock_ready_volume(text) to comind_runbook_write_test;

revoke all on table comind_drb_write_test.operations from public, anon, authenticated;
-- Supabase/default privilege configurations can grant service or viewer roles access.
-- Revoke explicit grants if those roles exist; never alter #555's own schema.
do $$
declare other_role text;
begin
  foreach other_role in array array['comind_runbook_scheduler_login','comind_runbook_console_login','service_role'] loop
    if exists (select 1 from pg_roles where rolname = other_role) then
      execute format('revoke all on schema comind_drb_write_test from %I', other_role);
      execute format('revoke all on table comind_drb_write_test.operations from %I', other_role);
      execute format('revoke all on function comind_drb_write_test.lock_ready_volume(text) from %I', other_role);
    end if;
  end loop;
end
$$;
grant usage on schema comind_drb_write_test to comind_runbook_write_test;
grant select, insert, update, delete on table comind_drb_write_test.operations to comind_runbook_write_test;

commit;
