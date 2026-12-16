-- In-memory pg_cron interface. There is deliberately no launcher or network.
create role anon;
create role authenticated;
create role service_role;
create schema cron;
create table cron.job (
  jobid bigint generated always as identity primary key,
  jobname text not null unique,
  schedule text not null,
  command text not null,
  database text not null default current_database(),
  username name not null default current_user,
  active boolean not null default true
);
create table cron.job_run_details (
  runid bigint generated always as identity primary key,
  jobid bigint not null references cron.job,
  command text not null,
  status text not null,
  return_message text,
  end_time timestamptz
);
create function cron.schedule(p_name text, p_schedule text, p_command text)
returns bigint language sql as $$
  insert into cron.job(jobname,schedule,command) values(p_name,p_schedule,p_command)
  returning jobid;
$$;
create function cron.alter_job(p_job bigint, active boolean)
returns void language sql as $$
  update cron.job j set active=alter_job.active where j.jobid=p_job and j.username=current_user;
$$;

create schema fixture;
create table fixture.assignment (
  id text primary key,
  title text not null,
  description text
);
insert into fixture.assignment values
  ('brand','BRAND-TEST / site identity','Branding brief in plain text'),
  ('valid','AGCOL-004 / Reviewer','{"profile_id":"reviewer","brief":{"deps":["Author"]}}');

-- Materialize the unguarded cast to deterministically reproduce evaluation
-- before filtering. This is a reduced query, independent of planner choices.
create function fixture.legacy_delivery() returns void language sql as $$
  with candidates as materialized (
    select title, description::jsonb as payload from fixture.assignment
  )
  select from candidates where title='AGCOL-004 / Reviewer' and payload->>'profile_id'='reviewer';
$$;

create table fixture.delivery (assignment_id text primary key);

-- Reduced source_routes and idempotent inbox insert from #645's install.sql.
-- Project, participant, scope and digest joins are represented by fixture values.
create function fixture.guarded_delivery() returns void language sql as $$
  insert into fixture.delivery
  select t.id from fixture.assignment t
  where t.title='AGCOL-004 / Reviewer'
  and case when pg_input_is_valid(t.description,'jsonb') then
    t.description::jsonb->>'profile_id'='reviewer'
    and t.description::jsonb->'brief'->'deps' ? 'Author'
  else false end
  on conflict do nothing;
$$;

create table fixture.healthy_receipts (id bigint generated always as identity);
create function fixture.heartbeat() returns void language sql as $$
  insert into fixture.healthy_receipts default values;
$$;

-- A tick only runs an active job. The subtransaction rolls back failed effects
-- and the scheduler adapter preserves only a synthetic SQLSTATE classification.
create function fixture.tick(p_job bigint) returns bigint language plpgsql as $$
declare j cron.job; result text := 'succeeded'; message text; next_run bigint;
begin
  select * into j from cron.job where jobid=p_job and active;
  if not found then return null; end if;
  begin
    execute j.command;
  exception when others then
    result := 'failed';
    message := sqlstate;
  end;
  insert into cron.job_run_details(jobid,command,status,return_message,end_time)
    values(j.jobid,j.command,result,message,clock_timestamp()) returning runid into next_run;
  return next_run;
end$$;

select cron.schedule('agcol004-private-draft-delivery','* * * * *','select fixture.legacy_delivery()');
select cron.schedule('foundry648-test-rehearsal','* * * * *','select fixture.heartbeat()');
