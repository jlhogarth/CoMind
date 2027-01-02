-- Separate authorization for PROOF on this task and a single private verdict.
alter table agcol004.forge_host_admission
  add column if not exists reviewer_run_id bigint unique check (reviewer_run_id > 0 and reviewer_run_id <> run_id and reviewer_run_id=qualified_review_run);
create table if not exists agcol004.forge_review_receipt (
  task_id uuid primary key references agcol004.private_output(task_id),
  author_run bigint not null references agcol004.forge_host_admission(run_id),
  reviewer_run bigint not null unique references agcol004.forge_host_admission(reviewer_run_id),
  profile_id uuid not null check (profile_id='30c14d03-745e-48c4-9e77-d0cc45ff4795'),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  verdict text not null check (verdict in ('ACCEPT','HOLD')),
  findings jsonb not null check (jsonb_typeof(findings)='object'),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table agcol004.forge_review_receipt enable row level security;
revoke all on agcol004.forge_review_receipt from public,anon,authenticated,service_role;

create table if not exists agcol004.forge_recovery_input (
  task_id uuid primary key references comind.cm_foundry_work_lease(task_id),
  author_run bigint not null references agcol004.forge_host_admission(run_id),
  epoch bigint not null check (epoch=2),
  brief text not null,
  evidence jsonb not null check (jsonb_typeof(evidence)='array'),
  output_digest text check (output_digest ~ '^[0-9a-f]{64}$')
);
alter table agcol004.forge_recovery_input enable row level security;
revoke all on agcol004.forge_recovery_input from public,anon,authenticated,service_role;
