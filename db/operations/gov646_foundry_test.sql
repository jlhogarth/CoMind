-- #646 only. Apply to isolated CoMind Foundry Test via its approved migration channel.
begin;
do $$
begin
  if not exists (select 1 from pg_roles where rolname='outcomes_646_worker') then
    create role outcomes_646_worker nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
  elsif exists (select 1 from pg_roles where rolname='outcomes_646_worker' and
    (rolcanlogin or rolinherit or rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)) then
    raise exception 'Unexpected worker role';
  end if;
end $$;
grant outcomes_646_worker to postgres;
create schema if not exists outcomes_646;
revoke all on schema outcomes_646 from public,anon,authenticated,service_role;
create table if not exists outcomes_646.enrollment (
  run_id text primary key check (run_id ~ '^[1-9][0-9]{0,18}$'),
  attempt text not null check (attempt ~ '^[1-9][0-9]{0,9}$'),
  merge_sha text not null check (merge_sha ~ '^[a-f0-9]{40}$'),
  head_sha text not null check (head_sha ~ '^[a-f0-9]{40}$'),
  targets text[] not null check (array_length(targets,1)=3),
  enabled boolean not null default false,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (expires_at>issued_at and expires_at<=issued_at+interval '2 hours')
);
create unique index if not exists one_646_active on outcomes_646.enrollment(enabled) where enabled;
create table if not exists outcomes_646.journal (
  run_id text primary key references outcomes_646.enrollment,
  version integer not null default 0 check (version>=0),
  snapshot jsonb not null default '[]'::jsonb check (jsonb_typeof(snapshot)='array' and jsonb_array_length(snapshot)<=3),
  updated_at timestamptz not null default now()
);
create table if not exists outcomes_646.evidence (
  run_id text not null references outcomes_646.enrollment,
  version integer not null, event text not null, at_time timestamptz not null default now(),
  details jsonb not null, primary key(run_id,version)
);
revoke all on all tables in schema outcomes_646 from public,anon,authenticated,service_role;
grant usage on schema outcomes_646 to outcomes_646_worker;
grant select on outcomes_646.enrollment,outcomes_646.journal to outcomes_646_worker;
grant update(version,snapshot,updated_at) on outcomes_646.journal to outcomes_646_worker;
grant insert on outcomes_646.evidence to outcomes_646_worker;
alter table outcomes_646.enrollment enable row level security;
alter table outcomes_646.journal enable row level security;
alter table outcomes_646.evidence enable row level security;
do $$
begin
  if not exists(select from pg_policies where schemaname='outcomes_646' and tablename='enrollment' and policyname='active_646') then
    create policy active_646 on outcomes_646.enrollment for select to outcomes_646_worker
      using (enabled and expires_at>clock_timestamp() and issued_at<=clock_timestamp());
  end if;
  if not exists(select from pg_policies where schemaname='outcomes_646' and tablename='journal' and policyname='bound_646') then
    create policy bound_646 on outcomes_646.journal to outcomes_646_worker
      using (run_id in (select run_id from outcomes_646.enrollment))
      with check (run_id in (select run_id from outcomes_646.enrollment));
  end if;
  if not exists(select from pg_policies where schemaname='outcomes_646' and tablename='evidence' and policyname='append_646') then
    create policy append_646 on outcomes_646.evidence for insert to outcomes_646_worker
      with check (run_id in (select run_id from outcomes_646.enrollment));
  end if;
end $$;
commit;
