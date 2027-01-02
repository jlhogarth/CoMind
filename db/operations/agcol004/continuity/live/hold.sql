begin;
select pg_advisory_xact_lock(hashtext('wf643.live'));
do $$begin
 if (select count(*) from agcol004.live_run where revoked is not null)<>2 or exists(select from agcol004.live_task where agent in ('PROOF','ATLAS') and digest is not null) then raise exception 'reconcile'; end if;
end $$;
alter table agcol004.live_run rename to live_run_v2;
create table agcol004.live_run(like agcol004.live_run_v2 including all);
revoke all on agcol004.live_run from public,anon,authenticated;
-- Require explicit, machine-checkable contract fields in addition to independent model review.
create or replace function agcol004.pair_quality(radar text, scout text, review text)
returns boolean language sql immutable as $$
 select coalesce(
   split_part(radar,E'\n',1)='HOLD | liveness only | 0 outputs'
   and radar !~* '(technically ready|workforce is ready|ready for (production|launch)|launch approved)'
   and radar ~* 'digest' and radar ~* 'completed lease' and radar ~* 'revoked grant'
   and split_part(scout,E'\n',1)='CONTROL vs LOST_ACK | 1 verified output per task | 0 duplicates | 0 open grants'
   and scout ~* 'after commit' and scout ~* 'before retry'
   and concat_ws(' ',radar,scout,review) !~* '(ensures|grants|confers|establishes|provides|authorizes|gives) (production authority|production access|deployment)'
   and review like 'ACCEPT %' and review ilike '%RADAR%' and review ilike '%Scout%',false)
$$;
revoke all on function agcol004.pair_quality(text,text,text) from public,anon,authenticated;
create or replace view agcol004.live_quality with (security_invoker=true) as
 with docs as (
 select jsonb_object_agg(a.agent,o.body) as content
 from agcol004.live_task a join agcol004.private_output o on o.task_id=a.tid
 join comind.cm_foundry_work_lease l on l.task_id=a.tid
 join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id
 where a.digest=o.digest and o.digest=encode(sha256(convert_to(o.body,'UTF8')),'hex')
 and a.target=o.target and g.revoked_at is not null and l.state='completed' and l.fencing_epoch=o.epoch)
 select agcol004.pair_quality(content->>'RADAR',content->>'Scout',content->>'PROOF') as eligible from docs;
revoke all on agcol004.live_quality from public,anon,authenticated;
create or replace function agcol004.live_step(lane_in text,run_in bigint,rev text,agent_in text,answer text,expected text) returns jsonb
language plpgsql security invoker as $$
declare
 t agcol004.live_task; w agcol004.work_scope; c jsonb; pair text; drafts jsonb; verdict text;
 inbox jsonb; feedback jsonb; proof text; stamp text;
begin
 perform pg_advisory_xact_lock(hashtext('wf643.live'));
 if not exists(select from agcol004.live_run where lane=lane_in and rid=run_in and revision=rev and expires>clock_timestamp() and revoked is null for share)
 or not exists(select from agcol004.host_progress where enabled and last_seen>clock_timestamp()-interval '150 seconds' for share)
 or (select count(*) from agcol004.availability where slot>='2026-12-14 03:19Z' and slot<'2026-12-14 04:07Z' and successful=1 and failures=0 and roles_ok=17 and outputs=0)<>48
 then return null; end if;
 select * into strict t from agcol004.live_task where agent=agent_in for update;
 if lane_in<>(case when t.agent='PROOF' then 'review' else 'author' end) then return null; end if;
 if exists(select from agcol004.live_task a where a.digest is not null and not exists(
 select from agcol004.private_output o join comind.cm_foundry_capability_grant g using(grant_id)
 join comind.cm_foundry_work_lease l using(task_id)
 where o.task_id=a.tid and o.target=a.target and o.digest=a.digest and o.digest=encode(sha256(convert_to(o.body,'UTF8')),'hex')
 and g.revoked_at is not null and l.state='completed' and l.fencing_epoch=o.epoch)) then raise exception 'invalid receipt'; end if;
 if t.digest is not null then
  if answer is not null then raise exception 'reconcile first'; end if;
  return jsonb_build_object('done',t.digest,'released',(select eligible from agcol004.live_quality) and exists(select from agcol004.live_release));
 end if;
 if t.agent in ('PROOF','ATLAS') then
  select string_agg(a.agent||'/'||o.digest,',' order by a.agent),jsonb_object_agg(a.agent,o.body)
  into pair,drafts from agcol004.live_task a join agcol004.private_output o on o.task_id=a.tid and a.digest=o.digest
  where a.agent in ('RADAR','Scout') having count(*)=2;
  if t.agent='ATLAS' and exists(select from agcol004.live_run where lane='review' and revoked is not null)
   and not exists(select from agcol004.live_task where agent='PROOF' and digest is not null) then return '{"held":true}'; end if;
  if pair is null then return '{"wait":true}'; end if;
  if t.agent='ATLAS' then
   select a.digest into proof from agcol004.live_release r join agcol004.live_task a on a.agent='PROOF' and a.digest=r.verdict
    where r.downstream=t.tid and r.pair=(select string_agg(b.agent||'/'||b.digest,',' order by b.agent) from agcol004.live_task b where b.agent in ('RADAR','Scout'));
   if proof is null or not (select eligible from agcol004.live_quality) then
    if exists(select from agcol004.live_task where agent='PROOF' and digest is not null) then return '{"held":true}'; end if;
    return '{"wait":true}';
   end if;
  end if;
 end if;
 select * into strict w from agcol004.work_scope where task_id=t.tid and target=t.target and display_name=t.agent;
 execute format('set local role %I',w.principal);
 select agcol004.read_inbox(),agcol004.read_feedback() into inbox,feedback;
 if exists(select from jsonb_array_elements(feedback) x where x->>'action' is distinct from 'prompt' or t.agent<>'PROOF' or (x->>'instruction') not like '[Workforce Test · PROOF · WF643 / Duty review / PROOF · 62abd958-72ad-44e0-b91c-83c3023c887a]%') then raise exception 'operator review'; end if;
 stamp:=concat_ws('|',t.target,pair,proof);
 if answer is null then
  reset role;
  return jsonb_build_object('stamp',stamp,'brief',w.description,'drafts',drafts,'pair',pair,'inboxCount',jsonb_array_length(inbox));
 end if;
 if expected is distinct from stamp or length(answer) not between 100 and 2300 or position('48' in answer)=0 then raise exception 'invalid answer'; end if;
 if t.agent='PROOF' and answer !~ '^(ACCEPT|HOLD) ' then raise exception 'invalid review'; end if;
 c:=agcol004.work_private(t.tid);
 if c is null then raise exception 'not eligible'; end if;
 verdict:=answer||E'\nTest availability 2026-12-14 03:19 to 04:06 UTC inclusive. 48 successful slots, 17 roles, zero observed outputs. No launch authority.'
   ||coalesce(E'\nSources '||pair,'')||coalesce(E'\nReview '||proof,'');
 perform agcol004.work_private(t.tid,(c->>'epoch')::bigint,(c->>'token')::uuid,verdict);
 reset role;
 update agcol004.live_task a set digest=o.digest,worker=run_in,stored=clock_timestamp() from agcol004.private_output o
 where o.task_id=t.tid and a.tid=t.tid returning a.digest into strict proof;
 if t.agent='PROOF' and (select eligible from agcol004.live_quality) then
  insert into agcol004.live_release(downstream,pair,verdict)
   select a.tid,pair,proof from agcol004.live_task a join agcol004.work_scope b on b.task_id=a.tid and b.target=a.target
   where a.agent='ATLAS';
  if not found then raise exception 'stale downstream'; end if;
 end if;
 return jsonb_build_object('stored',proof);
end $$;
revoke all on function agcol004.live_step(text,bigint,text,text,text,text) from public,anon,authenticated;


do $$
declare
 r text:=E'HOLD | liveness only | 0 outputs\nCheck digest, completed lease and revoked grant.';
 s text:=E'CONTROL vs LOST_ACK | 1 verified output per task | 0 duplicates | 0 open grants\nInterrupt after commit and verify before retry.';
 v text:='ACCEPT RADAR and Scout for private design only.';
begin
 if agcol004.pair_quality(r,s||' ensures production authority',v) or not agcol004.pair_quality(r,s,v) or agcol004.pair_quality(r||' Technically ready.',s,v)
 or agcol004.pair_quality(r,'48 successful heartbeats',v)
 or agcol004.pair_quality(r,replace(s,'1 verified','0 verified'),v)
 or agcol004.pair_quality(r,s,'HOLD RADAR and Scout')
 or agcol004.pair_quality(null,s,v)
 or agcol004.pair_quality(r,replace(s,'after commit','before commit'),v)
 then raise exception 'pair regression'; end if;
end $$;
commit;
