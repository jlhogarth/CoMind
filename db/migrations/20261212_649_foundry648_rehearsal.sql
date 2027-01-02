begin;
do $$
declare duty_name text;
begin
  foreach duty_name in array array['planner','runner','tester'] loop
    if to_regrole('f648_'||duty_name) is null then
      execute format('create role %I nologin','f648_'||duty_name);
    end if;
    execute format('grant %I to postgres','f648_'||duty_name);
    insert into foundry648.binding values ('72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8','f648_'||duty_name,duty_name)
      on conflict do nothing;
  end loop;
end $$;
grant usage on schema foundry648 to f648_planner,f648_runner,f648_tester;
grant execute on function foundry648.act(uuid,bigint,uuid,text,jsonb) to f648_planner,f648_runner,f648_tester;

create table if not exists foundry648.pilot (
  discussion uuid primary key references foundry648.review,
  proposal jsonb not null,
  snapshot jsonb,
  live_digest text,
  previous_digest text,
  promoted_version bigint,
  restored boolean default false
);
revoke all on foundry648.pilot from public,anon,authenticated,service_role;
insert into foundry648.pilot(discussion,proposal) values ('72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8','{"source":"https://proceedings.iclr.cc/paper_files/paper/2025/file/d813d324dbf0598bbdc9c8e79740ed01-Paper-Conference.pdf#page=10","conclusion":"Evaluate branch-local withdrawal on structured clauses. LongMemEval tested time filtering. Branch behavior is our hypothesis.","objective":"Keep EU withdrawal separate from a conditional UK withdrawal in one owner message.","scope":"Isolated Test fixtures only. No live approvals, archive changes or deployments to Production.","owner":"CoMind Test pilot 648","cost":"Existing PostgreSQL compute only. No paid model calls.","dependencies":"Structured owner clauses, ancestry, and as-of cutoff. Natural-language extraction remains separate.","steps":"Build a decision snapshot from owner clauses on the selected path. Ignore assistant recaps. Preserve pending conditions. Compare with independently specified expectations.","tests":"Verify six topic, time and branch queries including source clause IDs. Any mismatch fails.","rollback":"After separate Test release approval, switch an isolated Test pointer, read back its digest and restore the prior pointer on the next tick."}')
on conflict do nothing;

create or replace function foundry648.build_snapshot() returns jsonb
language sql immutable set search_path=pg_catalog as $$
  with clauses(branch,turn,topic,author,decision,source) as (values
    ('root',1,'EU','owner','approved','1a'),
    ('root',1,'UK','owner','approved','1b'),
    ('A',2,'EU','owner','withdrawn','2a'),
    ('A',2,'UK','owner','conditional','2b'),
    ('A',3,'EU','assistant','approved','3a')),
  queries as (
    select branch,cutoff,topic from (values ('A',1),('A',3),('B',3)) q(branch,cutoff)
      cross join (values ('EU'),('UK')) t(topic)
  )
  select jsonb_object_agg(q.branch||q.cutoff||q.topic,
    concat_ws('/',last_act.decision,last_act.source,pending.source))
  from queries q
  left join lateral (
    select c.* from clauses c where c.branch in ('root',q.branch)
      and c.topic=q.topic and c.turn<=q.cutoff and c.author='owner'
      and c.decision<>'conditional' order by turn desc limit 1
  ) last_act on true
  left join lateral (
    select c.source from clauses c where c.branch in ('root',q.branch)
      and c.topic=q.topic and c.turn between last_act.turn and q.cutoff
      and c.author='owner' and c.decision='conditional' order by turn desc limit 1
  ) pending on true
$$;

create or replace function foundry648.step() returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare
  r foundry648.review;
  p foundry648.pilot;
  outcome foundry648.event;
  target constant uuid := '72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8';
  actor text := current_setting('role');
  digest text;
  action text;
  data jsonb := '{}'::jsonb;
begin
  select * into strict r from foundry648.review where discussion=target for update;
  select * into strict p from foundry648.pilot where discussion=target for update;
  digest := encode(sha256(convert_to(p.snapshot::text,'UTF8')),'hex');
  if actor='f648_runner' and p.promoted_version is not null and not p.restored then
    if p.live_digest is distinct from digest then raise exception 'Unexpected Test pointer'; end if;
    update foundry648.pilot set live_digest=previous_digest, restored=true where discussion=target;
    if (select live_digest from foundry648.pilot where discussion=target) is distinct from p.previous_digest
      then raise exception 'Restore failed'; end if;
    action := 'comment';
    data := jsonb_build_object('text','Test rollback verified for '||digest);
  elsif r.plan is distinct from p.proposal then
    return 'waiting for reviewed proposal';
  elsif actor='f648_runner' and r.state='approved' then
    action := 'dispatch';
    data := '{"target":"Test"}';
  elsif actor='f648_runner' and r.state in ('pausing','revoking','stopping') and r.builder=actor then
    action := 'settle';
    data := jsonb_build_object('operation',r.active_operation,'effect','cancelled','evidence','Snapshot build cancelled before execution');
  elsif actor='f648_runner' and r.state='running' and r.builder=actor then
    update foundry648.pilot set snapshot=foundry648.build_snapshot(),promoted_version=null,
      restored=false where discussion=target returning snapshot into p.snapshot;
    digest := encode(sha256(convert_to(p.snapshot::text,'UTF8')),'hex');
    action := 'settle';
    data := jsonb_build_object('operation',r.active_operation,'effect','completed',
      'sha256',digest,'evidence',p.snapshot::text);
  elsif actor='f648_tester' and r.state='built' and digest=r.artifact then
    action := case when p.snapshot='{"A1EU":"approved/1a","A1UK":"approved/1b",
      "A3EU":"withdrawn/2a","A3UK":"approved/1b/2b","B3EU":"approved/1a","B3UK":"approved/1b"}'::jsonb
      then 'pass' else 'fail' end;
    data := jsonb_build_object('sha256',digest,'evidence','Exact comparison of six branch and source results: '||action);
  elsif actor='f648_runner' and r.state='release_authorized' and p.promoted_version is null and digest=r.artifact then
    update foundry648.pilot set previous_digest=live_digest,live_digest=digest,
      promoted_version=r.version where discussion=target;
    if (select live_digest from foundry648.pilot where discussion=target) is distinct from digest
      then raise exception 'Readback failed'; end if;
    action := 'comment';
    data := jsonb_build_object('text','Isolated Test promotion verified for '||digest);
  else
    return 'idle';
  end if;
  outcome := foundry648.act(target,r.version,gen_random_uuid(),action,data);
  return outcome.resulting_state;
end $$;
revoke all on function foundry648.step(),foundry648.build_snapshot() from public,anon,authenticated,service_role;
grant execute on function foundry648.step() to f648_runner,f648_tester;
commit;