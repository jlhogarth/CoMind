create table agcol004.host_progress(
 singleton boolean primary key check(singleton), last_seq bigint not null default 0,
 last_seen timestamptz, enabled boolean not null default true);
insert into agcol004.host_progress(singleton) values (true);
-- Commissioned transport probes only. Business assignments remain in work_scope.
create table agcol004.host_probe_task(
 id uuid primary key default gen_random_uuid(), predecessor uuid references agcol004.host_probe_task(id),
 challenge uuid not null default gen_random_uuid(), expires timestamptz not null,
 claimed_at timestamptz, accepted_at timestamptz, digest text,
 check(predecessor is distinct from id));
revoke all on agcol004.host_progress,agcol004.host_probe_task from public,anon,authenticated,service_role;
alter table agcol004.host_progress enable row level security;
alter table agcol004.host_probe_task enable row level security;
create function agcol004.host_probe_tick(seq bigint, task uuid, proof text)
returns jsonb language plpgsql set search_path=pg_catalog as $$
declare t agcol004.host_probe_task; begin
 update agcol004.host_progress set last_seq=seq,last_seen=clock_timestamp()
 where singleton and enabled and last_seq<seq;
 if not found then return '{}'::jsonb; end if;
 if task is not null then
   update agcol004.host_probe_task set accepted_at=clock_timestamp(),digest=proof
   where id=task and claimed_at is not null and accepted_at is null and expires>clock_timestamp()
   and proof=encode(sha256(convert_to('AGCOL-004:'||id::text||':'||challenge::text,'UTF8')),'hex');
 end if;
 select * into t from agcol004.host_probe_task a where accepted_at is null and expires>clock_timestamp()
 and (predecessor is null or exists(select from agcol004.host_probe_task p where p.id=a.predecessor and p.accepted_at is not null))
 order by claimed_at nulls last,id limit 1 for update;
 if not found then return '{}'::jsonb; end if;
 update agcol004.host_probe_task set claimed_at=coalesce(claimed_at,clock_timestamp()) where id=t.id;
 return jsonb_build_object('id',t.id,'challenge',t.challenge);
end $$;
revoke all on function agcol004.host_probe_tick(bigint,uuid,text) from public,anon,authenticated,service_role;