-- Run only on Test. Fixture principals and all changes roll back.
begin;
create role fixture648_owner nologin;
create role fixture648_runner nologin;
create role fixture648_tester nologin;
grant fixture648_owner,fixture648_runner,fixture648_tester to postgres;
grant usage on schema foundry648 to fixture648_owner,fixture648_runner,fixture648_tester;
grant execute on function foundry648.act(uuid,bigint,uuid,text,jsonb)
  to fixture648_owner,fixture648_runner,fixture648_tester;
create temporary table pilot as select deliberation_id as id from comind.cm_foundry_deliberation
  where task_id='9c56cbc5-0a25-4c5e-8215-54040e428088' and status='open';
grant select on pilot to fixture648_owner,fixture648_runner,fixture648_tester;
insert into foundry648.review(discussion) select id from pilot on conflict do nothing;
insert into foundry648.binding select id,('fixture648_'||duty)::name,duty from pilot
  cross join unnest(array['owner','runner','tester']) duty;

create function pg_temp.check_step(rev int, cmd text, data jsonb, wanted text,
  op uuid default gen_random_uuid()) returns void language plpgsql as $$
declare actual text;
begin
  begin
    actual := (foundry648.act((select id from pilot),rev,op,cmd,data)).resulting_state;
  exception when raise_exception then
    if wanted=sqlerrm then return; end if;
    raise;
  end;
  if actual is distinct from wanted then raise exception 'Unexpected state %',actual; end if;
end $$;
create function pg_temp.proposal() returns jsonb language sql as $$
  select '{"source":"synthetic withdrawal","conclusion":"evaluate","objective":"isolate branches",
    "scope":"fixture","owner":"fixture","cost":"zero","dependencies":"none","steps":"compare",
    "tests":"sibling unchanged","rollback":"discard fixture"}'::jsonb
$$;
set local role fixture648_owner;
select pg_temp.check_step(0,'plan',pg_temp.proposal(),'review');
select pg_temp.check_step(1,'deny','{"target":"Test"}','denied');
set local role fixture648_runner;
select pg_temp.check_step(2,'dispatch','{"target":"Test"}','Action unavailable');
set local role fixture648_owner;
select pg_temp.check_step(2,'plan',pg_temp.proposal(),'review');
select pg_temp.check_step(3,'approve','{"target":"Test","production_authorized":true}','Action unavailable');
select pg_temp.check_step(3,'approve','{"target":"Test","release_target":"Production"}','Action unavailable');
select pg_temp.check_step(3,'approve','{"target":"test"}','Action unavailable');
select pg_temp.check_step(3,'approve','{"target":"Test"}','approved');
set local role fixture648_runner;
select pg_temp.check_step(4,'dispatch','{"target":"Production"}','Action unavailable');
select pg_temp.check_step(4,'dispatch','{"target":"Test","release_target":"Production"}','Action unavailable');
select pg_temp.check_step(4,'dispatch','{"target":"Test"}','running','00000000-0000-4000-8000-000000000648');
select pg_temp.check_step(4,'dispatch','{"target":"Test"}','running','00000000-0000-4000-8000-000000000648');
set local role fixture648_owner;
select pg_temp.check_step(5,'pause','{}','pausing');
select pg_temp.check_step(6,'plan',pg_temp.proposal(),'Action unavailable');
set local role fixture648_runner;
select pg_temp.check_step(6,'settle','{"operation":"00000000-0000-4000-8000-000000000648","effect":"cancelled","evidence":"fixture"}','paused');
set local role fixture648_owner;
select pg_temp.check_step(7,'plan',pg_temp.proposal()||'{"scope":"changed"}','review');
set local role fixture648_runner;
select pg_temp.check_step(4,'dispatch','{"target":"Test"}','Stale revision or invalid request');
select pg_temp.check_step(8,'dispatch','{"target":"Test"}','Action unavailable');
set local role fixture648_owner;
select pg_temp.check_step(8,'approve','{"target":"Production"}','Action unavailable');
select pg_temp.check_step(8,'approve','{"target":"Test"}','approved');
set local role fixture648_runner;
select pg_temp.check_step(9,'dispatch','{"target":"Test"}','running','00000000-0000-4000-8000-000000000649');
select pg_temp.check_step(10,'settle',jsonb_build_object('operation','00000000-0000-4000-8000-000000000649',
  'effect','completed','evidence','fixture','sha256',repeat('a',64)),'built');
set local role fixture648_tester;
select pg_temp.check_step(11,'pass',jsonb_build_object('sha256',repeat('a',64),'evidence','fixture'),'candidate');
set local role fixture648_owner;
select pg_temp.check_step(12,'authorize_test_release',jsonb_build_object('sha256',repeat('b',64),'target','Test'),'Action unavailable');
select pg_temp.check_step(12,'authorize_test_release',jsonb_build_object('sha256',repeat('a',64),'target','Production'),'Action unavailable');
select pg_temp.check_step(12,'authorize_test_release',jsonb_build_object('sha256',repeat('a',64),'target','Test','production_authorized',true),'Action unavailable');
select pg_temp.check_step(12,'authorize_test_release',jsonb_build_object('sha256',repeat('a',64),'target','Test'),'release_authorized');
select pg_temp.check_step(13,'plan',pg_temp.proposal(),'review');
select pg_temp.check_step(14,'approve','{"target":"Test"}','approved');
set local role fixture648_runner;
select pg_temp.check_step(15,'dispatch','{"target":"Test"}','running','00000000-0000-4000-8000-000000000650');
set local role fixture648_owner;
select pg_temp.check_step(16,'revoke','{}','revoking');
set local role fixture648_runner;
select pg_temp.check_step(15,'dispatch','{"target":"Test"}','Dispatch no longer active','00000000-0000-4000-8000-000000000650');
select pg_temp.check_step(17,'settle','{"operation":"00000000-0000-4000-8000-000000000650","effect":"completed","evidence":"fixture"}','revoked');
select pg_temp.check_step(18,'dispatch','{"target":"Test"}','Action unavailable');
reset role;
insert into foundry648.binding select id,'user:00000000-0000-4000-8000-000000000648','board' from pilot;
grant select on pilot to authenticated;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000648';
do $$
declare snapshot jsonb;
begin
  snapshot := public.foundry648_review((select id from pilot));
  if snapshot->>'state' is distinct from 'revoked' then raise exception 'Readback failed'; end if;
  begin
    perform public.foundry648_review((select id from pilot),18,gen_random_uuid(),'stop','{}');
    raise exception 'Unexpected permission';
  exception when raise_exception then
    if sqlerrm <> 'Action unavailable' then raise; end if;
  end;
  snapshot := public.foundry648_review((select id from pilot),18,gen_random_uuid(),'comment','{"text":"Fixture review"}');
  if snapshot->>'version' is distinct from '19' then raise exception 'Comment failed'; end if;
end $$;
reset role;
select count(*) as receipts from foundry648.event where discussion=(select id from pilot);
rollback;
