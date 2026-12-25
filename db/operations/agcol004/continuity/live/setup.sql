-- One-shot Test installation only. Reconcile existing rows before execution.
begin;
do $$
declare m record; cap uuid; issuer uuid; task uuid; req uuid; target text; ttl timestamptz:=now()+interval '2 hours'; n integer:=0;
begin
 perform pg_advisory_xact_lock(hashtext('agcol004.duty_matrix'));
 for m in select v.*,p.org_id,p.actor_id from agcol004.duty_matrix v join comind.cm_foundry_agent_profile p using(profile_id) where v.display_name='PROOF' loop
  if m.mandate is null or m.artifact is null or jsonb_typeof(m.predecessors) is distinct from 'array' then raise exception 'Incomplete enrolled mandate'; end if;
  if exists(select from comind.cm_task where project_id=m.project_id and title='WF643 / Live pair review / '||m.display_name) then raise exception 'Existing assignment, reconcile'; end if;
  select capability_id into strict cap from comind.cm_foundry_capability where capability_code='agcol004.private.draft' and not cost_bearing and max_authority='C1';
  select actor_id into strict issuer from comind.cm_actor where org_id=m.org_id and handle='comind.development' and kind='service' and actor_id<>m.actor_id;
  insert into comind.cm_task(project_id,title,description)
  values(m.project_id,'WF643 / Live pair review / '||m.display_name,
    'Independently evaluate the exact WF643 duty drafts of RADAR and Scout against the first 48 Test slots. Require evidence, explicit limitations, actionable reconciliation and a controlled experiment. Hold incomplete work. Private technical assessment only.') returning task_id into task;
  select encode(sha256(convert_to(jsonb_build_array(t.task_id,t.title,t.description,m.profile_id,m.role_code,m.instruction_version)::text,'UTF8')),'hex') into strict target from comind.cm_task t where t.task_id=task;
  insert into comind.cm_foundry_authorization_request(requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs,status,expires_at)
  values(m.profile_id,m.actor_id,cap,m.project_id,task,'C1','isolated','private_output',target,'Scoped workforce readiness review',jsonb_build_array('AGCOL-004','#643',m.enrollment_task,target),'approved',ttl) returning authorization_request_id into req;
  insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,effective_until)
  values(req,'approved',issuer,'Joseph authorized role-specific pickup and performance in Foundry Test.',jsonb_build_array('#643',m.role_code,target),ttl);
  insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
  values(m.profile_id,cap,m.org_id,m.project_id,'isolated','C1',jsonb_build_object('task_id',task,'target_ref',target,'request_id',req),issuer,'WF643 duty review. One private draft.',ttl);
  insert into comind.cm_foundry_work_lease(task_id,not_before) values(task,'infinity');
  if not exists(select from agcol004.work_scope where task_id=task and principal=m.principal) then raise exception 'Unusable grant for %',m.display_name; end if;
  n:=n+1;
 end loop;
 if n<>1 then raise exception 'Expected one enrolled roles, found %',n; end if;
end $$;
create table agcol004.live_run(
 lane text primary key check(lane in ('author','review')), rid bigint unique not null, revision text not null, expires timestamptz not null, revoked timestamptz);
create table agcol004.live_task(
 agent text primary key, tid uuid unique not null, target text unique not null, digest text, worker bigint, stored timestamptz);
create table agcol004.live_release(
 downstream uuid primary key references agcol004.live_task(tid), pair text not null, verdict text not null, released timestamptz default clock_timestamp());
revoke all on agcol004.live_run,agcol004.live_task,agcol004.live_release from public,anon,authenticated;
insert into agcol004.live_task(agent,tid,target)
select display_name,task_id,target from agcol004.work_scope join comind.cm_foundry_work_lease using(task_id)
where state='ready' and attempt_count=0 and not_before='infinity'
and ((display_name='PROOF' and title='WF643 / Live pair review / PROOF') or target in
('0a1407bcb1410d4e474759070576645c0a51790983472be4126c99966d929487','643ad1016fa72b353f13d7bfe129da07e909b1074bab11878a8735874e588438','4dbbb9cf35ae1928f00210cfe9351ac72d7a8039bba40ac5756e209eeea2898f'));
do $$begin if (select count(*) from agcol004.live_task)<>4 then raise exception 'scope mismatch'; end if; end$$;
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
  return jsonb_build_object('done',t.digest,'released',exists(select from agcol004.live_release));
 end if;
 if t.agent in ('PROOF','ATLAS') then
  select string_agg(a.agent||'/'||o.digest,',' order by a.agent),jsonb_object_agg(a.agent,o.body)
  into pair,drafts from agcol004.live_task a join agcol004.private_output o on o.task_id=a.tid and a.digest=o.digest
  where a.agent in ('RADAR','Scout') having count(*)=2;
  if pair is null then return '{"wait":true}'; end if;
  if t.agent='ATLAS' then
   select a.digest into proof from agcol004.live_release r join agcol004.live_task a on a.agent='PROOF' and a.digest=r.verdict
    where r.downstream=t.tid and r.pair=(select string_agg(b.agent||'/'||b.digest,',' order by b.agent) from agcol004.live_task b where b.agent in ('RADAR','Scout'));
   if proof is null then return '{"wait":true}'; end if;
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
 if t.agent='PROOF' and answer like 'ACCEPT %' then
  insert into agcol004.live_release(downstream,pair,verdict)
   select a.tid,pair,proof from agcol004.live_task a join agcol004.work_scope b on b.task_id=a.tid and b.target=a.target
   where a.agent='ATLAS';
  if not found then raise exception 'stale downstream'; end if;
 end if;
 return jsonb_build_object('stored',proof);
end $$;
revoke all on function agcol004.live_step(text,bigint,text,text,text,text) from public,anon,authenticated;
commit;
