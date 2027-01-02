begin;
-- One read-only CHIST evaluation under Joseph's task-scoped Test authorization.
-- Browser observations are imported separately by the test runner.
create table if not exists foundry648.chist_observation (
  task_id uuid primary key references comind.cm_task,
  revision text not null check (revision ~ '^[a-f0-9]{40}$'),
  observed jsonb not null check (jsonb_typeof(observed)='object'),
  captured_at timestamptz not null default now()
);
create table if not exists foundry648.chist_verdict (
  task_id uuid primary key references foundry648.chist_observation,
  principal name not null,
  revision text not null,
  brief_sha256 text not null,
  passed boolean not null,
  evaluated_at timestamptz not null default now()
);
revoke all on foundry648.chist_observation,foundry648.chist_verdict from public,anon,authenticated,service_role;
create or replace function foundry648.evaluate_chist_brief() returns integer
language plpgsql security definer set search_path=pg_catalog as $$
declare
  n integer;
  expected constant jsonb := '{
    "a/EU":["I withdraw approval for EU deployment because costs might rise."],
    "a/UK":["We approved UK deployment.","If the audit fails, I withdraw approval for UK deployment."],
    "a/S3":[], "b/EU":["We approved EU deployment."], "b/UK":["We approved UK deployment."]
  }';
begin
  insert into foundry648.chist_verdict(task_id,principal,revision,brief_sha256,passed)
    select b.task_id,a.principal,o.revision,b.brief_sha256,o.observed=expected
    from agcol004.brief_receipt b
    join agcol004.agent_principal a on a.profile_id=b.profile_id and a.enabled
    join foundry648.chist_observation o on o.task_id=b.task_id
    where b.task_id='e60a9791-113b-48aa-8381-d6502e1235c8'
      and b.profile_id='cc67411c-1da0-4b15-8c8a-4d4d7533bc7c'
      and a.principal=current_setting('role')::name
    on conflict (task_id) do nothing;
  get diagnostics n=row_count;
  return n;
end $$;
revoke all on function foundry648.evaluate_chist_brief() from public,anon,authenticated,service_role;
grant usage on schema foundry648 to agcol004_cc67411c1da04b158c8a4d4d7533bc7c;
grant execute on function foundry648.evaluate_chist_brief() to agcol004_cc67411c1da04b158c8a4d4d7533bc7c;
commit;