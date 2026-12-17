-- Private, expiring admission for the existing FORGE duty. No default admission.
create table if not exists agcol004.forge_host_admission (
    run_id bigint primary key check (run_id > 0),
    revision text not null check (revision ~ '^[0-9a-f]{40}$'),
    task_id uuid not null check (task_id = '54002b34-4f56-44e4-aa7e-d78b4bb485aa'),
    target text not null check (target = '4f4ba268bf2c11fc044e5daa089e21eaf2932bf9a50fe56505099732e4b427bc'),
    qualified_review_run bigint not null check (qualified_review_run > 0),
    created_at timestamptz not null default clock_timestamp(),
    expires_at timestamptz not null,
    revoked_at timestamptz,
    check (expires_at > created_at and expires_at <= created_at + interval '30 minutes')
);
alter table agcol004.forge_host_admission enable row level security;
revoke all on agcol004.forge_host_admission from public, anon, authenticated, service_role;
