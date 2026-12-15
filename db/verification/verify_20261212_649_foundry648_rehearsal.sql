-- Run in Test with the pilot waiting for review. Isolated rehearsal, all effects rolled back.
begin;
do $$
begin
  if not exists(select from foundry648.review where discussion='72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8' and state='review') then
    raise exception 'Pilot must be awaiting review';
  end if;
end $$;
insert into foundry648.binding values ('72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8','postgres','owner');
select foundry648.act(discussion,version,gen_random_uuid(),'approve','{"target":"Test"}')
  from foundry648.review where discussion='72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8';
set local role f648_runner;
select foundry648.step();
reset role;
select foundry648.act(discussion,version,gen_random_uuid(),'pause','{}')
  from foundry648.review where discussion='72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8';
set local role f648_runner;
select foundry648.step();
reset role;
do $$
begin
  if not exists(select from foundry648.review where discussion='72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8' and state='paused' and active_operation is null) then
    raise exception 'Pause was not acknowledged';
  end if;
end $$;
select foundry648.act(discussion,version,gen_random_uuid(),'plan',plan)
  from foundry648.review where discussion='72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8';
select foundry648.act(discussion,version,gen_random_uuid(),'approve','{"target":"Test"}')
  from foundry648.review where discussion='72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8';
set local role f648_runner;
select foundry648.step();
select foundry648.step();
set local role f648_tester;
select foundry648.step();
reset role;
select foundry648.act(discussion,version,gen_random_uuid(),'authorize_test_release',
  jsonb_build_object('target','Test','sha256',artifact))
  from foundry648.review where discussion='72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8';
set local role f648_runner;
select foundry648.step();
select foundry648.step();
select foundry648.step();
reset role;
do $$
begin
  if not exists(select from foundry648.pilot where discussion='72ee71d9-b8ef-4667-9ee4-91c8ff2c1cd8'
     and restored and promoted_version is not null and live_digest is not distinct from previous_digest)
    then raise exception 'Test restore failed'; end if;
end $$;
select restored,live_digest,snapshot,version from foundry648.pilot join foundry648.review using(discussion);
rollback;