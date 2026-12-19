-- Resolve the existing commissioned Test case once and refuse missing or ambiguous bindings.
create schema if not exists agcol004;
revoke all on schema agcol004 from public,anon,authenticated;
create table if not exists agcol004.case_binding (
 singleton boolean primary key check(singleton), project_id uuid not null references comind.cm_project,
 discussion_id uuid not null references comind.cm_foundry_deliberation
);
revoke all on agcol004.case_binding from public,anon,authenticated;
do $$declare candidate record;begin
 select p.project_id,d.deliberation_id into strict candidate
 from comind.cm_project p join comind.cm_foundry_deliberation d using(project_id)
 where p.slug='agcol-004' and p.source_ref='https://github.com/jlhogarth/CoMind/issues/643'
 and p.meta->>'environment'='isolated' and d.status='open'
 and d.topic='AGCOL-004: Should a missing delivery acknowledgement trigger another dispatch? Test drafts only.'
 and (select count(*) from comind.cm_foundry_deliberation_participant dp where dp.deliberation_id=d.deliberation_id)=17;
 insert into agcol004.case_binding values(true,candidate.project_id,candidate.deliberation_id) on conflict do nothing;
 if not exists(select from agcol004.case_binding where project_id=candidate.project_id and discussion_id=candidate.deliberation_id) then raise exception 'Existing binding changed'; end if;
end $$;

-- Install only on canonical CoMind Test after verifying the project and discussion.
-- Every authorization names one source event and one receiving task.
do $guard$
begin
 if not exists (select from comind.cm_project where project_id=(select project_id from agcol004.case_binding)
   and slug='agcol-004' and meta->>'environment'='isolated') then raise exception 'Wrong Test target'; end if;
end $guard$;

create schema if not exists agcol004;
revoke all on schema agcol004 from public, anon, authenticated;
create table if not exists agcol004.delivery_scope (
 source_event uuid references comind.cm_foundry_deliberation_event,
 recipient_task uuid references comind.cm_task,
 recipient_profile uuid not null references comind.cm_foundry_agent_profile,
 digest text not null,
 primary key (source_event,recipient_task)
);
create table if not exists agcol004.inbox (
 source_event uuid, recipient_task uuid, digest text not null, delivered_at timestamptz not null default now(),
 primary key(source_event,recipient_task),
 foreign key(source_event,recipient_task) references agcol004.delivery_scope
);
create table if not exists agcol004.operator_branch (
 branch_id uuid primary key default gen_random_uuid(), source_event uuid not null references comind.cm_foundry_deliberation_event,
 parent_id uuid references agcol004.operator_branch, operation_id uuid not null unique, author_id uuid not null,
 disposition text not null check(disposition in ('prompt','approve','deny')), body text not null check(length(body) between 1 and 2000),
 created_at timestamptz not null default now()
);
revoke all on all tables in schema agcol004 from public,anon,authenticated;
-- Scope this exercise to the approved project, immutable proposal and participant.
create or replace view agcol004.source_routes as
 select e.deliberation_event_id as source_event, t.task_id as recipient_task,
 recipient.profile_id as recipient_profile, encode(sha256(convert_to(e.claim,'UTF8')),'hex') as digest
 from comind.cm_foundry_deliberation d
 join comind.cm_project project using(project_id)
 join comind.cm_foundry_deliberation_participant sender using(deliberation_id)
 join comind.cm_foundry_agent_profile sp on sp.profile_id=sender.profile_id and sp.org_id=project.org_id
 join comind.cm_foundry_deliberation_event e on e.participant_id=sender.participant_id and e.deliberation_id=d.deliberation_id
 join comind.cm_foundry_deliberation_participant recipient on recipient.deliberation_id=d.deliberation_id
 join comind.cm_foundry_agent_profile rp on rp.profile_id=recipient.profile_id and rp.org_id=project.org_id
 join comind.cm_task t on t.project_id=project.project_id and t.title='AGCOL-004 / '||rp.display_name
 where d.deliberation_id=(select discussion_id from agcol004.case_binding) and d.project_id=(select project_id from agcol004.case_binding)
 and project.meta->>'environment'='isolated' and d.status='open' and sp.status='active' and rp.status='active'
 and e.event_type='proposal' and e.evidence_refs->>2='operator-relay:private-test-draft'
 and case when pg_input_is_valid(t.description, 'jsonb') then
   t.description::jsonb->>'profile_id'=rp.profile_id::text
   and t.description::jsonb->'brief'->'deps' ? sp.display_name
 else false end;

create or replace function agcol004.tick() returns integer language plpgsql security definer set search_path=pg_catalog as $$
declare delivered integer;
begin
 if not pg_try_advisory_xact_lock(hashtext('agcol004.dispatch')) then return 0; end if;
 insert into agcol004.inbox(source_event,recipient_task,digest)
 select s.source_event,s.recipient_task,s.digest from agcol004.delivery_scope s
 join agcol004.source_routes r using(source_event,recipient_task,recipient_profile,digest)
 where not exists(select from agcol004.inbox i where (i.source_event,i.recipient_task)=(s.source_event,s.recipient_task))
 and not exists(select from agcol004.operator_branch b where b.source_event=s.source_event and b.disposition='deny')
 order by s.recipient_task,s.source_event limit 32 on conflict do nothing;
 get diagnostics delivered=row_count;
 return delivered;
end $$;
revoke all on function agcol004.tick() from public,anon,authenticated;

-- An authenticated, enrolled operator can fork an exact artifact or a prior intervention.
-- A disposition records that operator's decision on this artifact. It never creates a provider grant.
create or replace function public.agcol004_intervene(source_id uuid,parent_branch uuid,operation uuid,kind text,note text)
 returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare who uuid:=auth.uid(); existing agcol004.operator_branch;
begin
 if who is null or not exists(select from comind.cm_agent_operations_operator where user_id=who) then raise exception 'Operator required' using errcode='42501'; end if;
 if not exists(select from comind.cm_foundry_deliberation_event e where e.deliberation_event_id=source_id and e.deliberation_id=(select discussion_id from agcol004.case_binding) and e.event_type='proposal')
 or (parent_branch is not null and not exists(select from agcol004.operator_branch b where b.branch_id=parent_branch and b.source_event=source_id and b.author_id=who)) then raise exception 'Source mismatch'; end if;
 perform pg_advisory_xact_lock(hashtext('agcol004.dispatch'));
 insert into agcol004.operator_branch(source_event,parent_id,operation_id,author_id,disposition,body)
 values(source_id,parent_branch,operation,who,kind,btrim(note)) on conflict(operation_id) do nothing;
 select * into strict existing from agcol004.operator_branch where operation_id=operation;
 if row(existing.author_id,existing.source_event,existing.parent_id,existing.disposition,existing.body)
 is distinct from row(who,source_id,parent_branch,kind,btrim(note)) then raise exception 'Operation already used'; end if;
 return existing.branch_id;
end $$;
revoke all on function public.agcol004_intervene(uuid,uuid,uuid,text,text) from public,anon;
grant execute on function public.agcol004_intervene(uuid,uuid,uuid,text,text) to authenticated;

-- This identity has no password, table access, or right to issue grants.
do $$ begin
 if not exists(select from pg_roles where rolname='agcol004_delivery') then create role agcol004_delivery nologin; end if;
 if exists(select from pg_roles where rolname='agcol004_delivery' and (rolcanlogin or rolsuper or rolcreaterole or rolbypassrls)) then raise exception 'Unsafe delivery identity'; end if;
end $$;
grant agcol004_delivery to postgres;
grant usage on schema agcol004 to agcol004_delivery;
grant execute on function agcol004.tick() to agcol004_delivery;

create or replace function public.agcol004_desk() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare who uuid:=auth.uid();
begin
 if who is null or not exists(select from comind.cm_agent_operations_operator where user_id=who) then raise exception 'Operator required' using errcode='42501'; end if;
 return jsonb_build_object('at',now(),'delivered',(select count(*) from agcol004.inbox),
 'last_tick',(select max(end_time) from cron.job_run_details where jobid=(select jobid from cron.job where jobname='agcol004-private-draft-delivery') and status='succeeded'),
 'artifacts',(select jsonb_agg(jsonb_build_object('id',e.deliberation_event_id,'agent',p.display_name,'body',e.claim,
 'source',e.evidence_refs->>0,'delivered',(select count(*) from agcol004.inbox i where i.source_event=e.deliberation_event_id)) order by p.display_name)
 from comind.cm_foundry_deliberation_event e join comind.cm_foundry_deliberation_participant dp using(deliberation_id,participant_id)
 join comind.cm_foundry_agent_profile p using(profile_id) where e.deliberation_id=(select discussion_id from agcol004.case_binding) and e.event_type='proposal'),
 'branches',(select coalesce(jsonb_agg(to_jsonb(b)-'author_id'-'operation_id' order by created_at),'[]'::jsonb) from agcol004.operator_branch b where author_id=who));
end $$;
revoke all on function public.agcol004_desk() from public,anon;
grant execute on function public.agcol004_desk() to authenticated;

-- Each isolated agent role has only two entry points. Broker enrollment is separate.
create table if not exists agcol004.agent_principal (
 principal name primary key, profile_id uuid not null unique references comind.cm_foundry_agent_profile,
 participant_id uuid not null unique references comind.cm_foundry_deliberation_participant,
 task_id uuid not null unique references comind.cm_task, enabled boolean not null default true
);
create table if not exists agcol004.agent_submission (
 operation uuid primary key, task_id uuid not null references comind.cm_task,
 event_id uuid not null unique references comind.cm_foundry_deliberation_event,
 request jsonb not null
);
revoke all on agcol004.agent_principal,agcol004.agent_submission from public, anon, authenticated;

create or replace function agcol004.bound_agent() returns agcol004.agent_principal
language plpgsql security definer set search_path=pg_catalog as $$
declare agent agcol004.agent_principal;
begin
 select a.* into agent from agcol004.agent_principal a
 join comind.cm_foundry_agent_profile p using(profile_id)
 join comind.cm_foundry_deliberation_participant dp on dp.participant_id=a.participant_id and dp.profile_id=a.profile_id
 join comind.cm_foundry_deliberation d on d.deliberation_id=dp.deliberation_id
 join comind.cm_task t on t.task_id=a.task_id and t.project_id=d.project_id
 where a.enabled and p.status='active' and d.status='open' and d.deliberation_id=(select discussion_id from agcol004.case_binding)
 and a.principal=coalesce(nullif(current_setting('role'),'none'),session_user);
 if agent.profile_id is null then raise exception 'Task principal required' using errcode='42501';end if;
 return agent;
end $$;
revoke all on function agcol004.bound_agent() from public,anon,authenticated;

create or replace function agcol004.read_inbox() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare agent agcol004.agent_principal:=agcol004.bound_agent();
begin
 return (select coalesce(jsonb_agg(jsonb_build_object('event',e.deliberation_event_id,'summary',e.claim,
  'evidence',e.evidence_refs,'digest',i.digest) order by i.delivered_at),'[]'::jsonb)
  from agcol004.inbox i join comind.cm_foundry_deliberation_event e on e.deliberation_event_id=i.source_event
  where i.recipient_task=agent.task_id and not exists(select from agcol004.operator_branch b where b.source_event=i.source_event and b.disposition='deny'));
end $$;

create or replace function agcol004.submit(operation_id uuid,parent_event uuid,kind text,summary text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare agent agcol004.agent_principal:=agcol004.bound_agent(); saved agcol004.agent_submission; event uuid;
 payload jsonb:=jsonb_build_array(parent_event,kind,summary);
begin
 if kind not in ('proposal','objection','dissent','verification_note') or summary is null
 or length(btrim(summary)) not between 1 and 2000 or operation_id is null then raise exception 'Invalid artifact';end if;
 perform pg_advisory_xact_lock(hashtext('agcol004.dispatch'));
 select * into saved from agcol004.agent_submission where operation=operation_id;
 if found then
  if saved.task_id<>agent.task_id or saved.request<>payload then raise exception 'Operation collision'; end if;
  return saved.event_id;
 end if;
 if not exists(select from agcol004.inbox i where i.source_event=parent_event and i.recipient_task=agent.task_id)
 and not exists(select from comind.cm_foundry_deliberation_event where deliberation_event_id=parent_event and participant_id=agent.participant_id) then raise exception 'Artifact outside task' using errcode='42501';end if;
 if exists(select from agcol004.operator_branch where source_event=parent_event and disposition='deny') then raise exception 'Operator hold' using errcode='42501';end if;
 insert into comind.cm_foundry_deliberation_event(deliberation_id,participant_id,event_type,claim,evidence_refs,round_number,arbitration_pass,reply_to_event_id)
 values((select discussion_id from agcol004.case_binding),agent.participant_id,kind,btrim(summary),
 jsonb_build_array('agcol004.agent-submission.v1',agent.task_id,operation_id,parent_event),2,0,parent_event) returning deliberation_event_id into event;
 insert into agcol004.agent_submission values(operation_id,agent.task_id,event,payload);
 -- Inherit only the originally approved outbound recipients of this speaker.
 insert into agcol004.delivery_scope(source_event,recipient_task,recipient_profile,digest)
 select distinct event,r.recipient_task,r.recipient_profile,encode(sha256(convert_to(btrim(summary),'UTF8')),'hex')
 from agcol004.source_routes r join comind.cm_foundry_deliberation_event seed on seed.deliberation_event_id=r.source_event
 join agcol004.delivery_scope permitted on (permitted.source_event,permitted.recipient_task)=(r.source_event,r.recipient_task)
 where seed.participant_id=agent.participant_id;
 return event;
end $$;
revoke all on function agcol004.read_inbox(),agcol004.submit(uuid,uuid,text,text) from public,anon,authenticated;

do $$declare row record; principal_name name;begin
 for row in select dp.profile_id,dp.participant_id,t.task_id from comind.cm_foundry_deliberation_participant dp
 join comind.cm_foundry_deliberation d using(deliberation_id) join comind.cm_task t on t.project_id=d.project_id
 and t.title like 'AGCOL-004 / %' and case when pg_input_is_valid(t.description, 'jsonb') then
   t.description::jsonb->>'profile_id'=dp.profile_id::text
 else false end
 where d.deliberation_id=(select discussion_id from agcol004.case_binding) loop
 principal_name:='agcol004_'||replace(row.profile_id::text,'-','');
 if not exists(select from pg_roles where rolname=principal_name) then execute format('create role %I nologin',principal_name);
 elsif not exists(select from agcol004.agent_principal where principal=principal_name and profile_id=row.profile_id) then raise exception 'Role collision'; end if;
 insert into agcol004.agent_principal values(principal_name,row.profile_id,row.participant_id,row.task_id,true) on conflict do nothing;
 execute format('grant %I to postgres',principal_name);
 execute format('grant usage on schema agcol004 to %I',principal_name);
 execute format('grant execute on function agcol004.read_inbox(),agcol004.submit(uuid,uuid,text,text) to %I',principal_name);
 end loop;
end $$;

create or replace function agcol004.tick() returns integer language plpgsql security definer set search_path=pg_catalog as $$
declare delivered integer;
begin
 if not pg_try_advisory_xact_lock(hashtext('agcol004.dispatch')) then return 0; end if;
 insert into agcol004.inbox(source_event,recipient_task,digest)
 select s.source_event,s.recipient_task,s.digest from agcol004.delivery_scope s
 join (
   select * from agcol004.source_routes
   union all
   select distinct post.event_id,r.recipient_task,r.recipient_profile,encode(sha256(convert_to(e.claim,'UTF8')),'hex')
   from agcol004.agent_submission post join comind.cm_foundry_deliberation_event e on e.deliberation_event_id=post.event_id
   join comind.cm_foundry_deliberation_event seed on seed.participant_id=e.participant_id and seed.deliberation_id=e.deliberation_id
   join agcol004.source_routes r on r.source_event=seed.deliberation_event_id
   where not exists(select from agcol004.operator_branch b where b.source_event=e.reply_to_event_id and b.disposition='deny')
 ) r using(source_event,recipient_task,recipient_profile,digest)
 where not exists(select from agcol004.inbox i where (i.source_event,i.recipient_task)=(s.source_event,s.recipient_task))
 and not exists(select from agcol004.operator_branch b where b.source_event=s.source_event and b.disposition='deny')
 order by s.recipient_task,s.source_event limit 32 on conflict do nothing;
 get diagnostics delivered=row_count;
 return delivered;
end $$;

create or replace function public.agcol004_desk() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare who uuid:=auth.uid();
begin
 if who is null or not exists(select from comind.cm_agent_operations_operator where user_id=who) then raise exception 'Operator required' using errcode='42501'; end if;
 return jsonb_build_object('at',now(),'delivered',(select count(*) from agcol004.inbox),
 'last_tick',(select max(end_time) from cron.job_run_details where jobid=(select jobid from cron.job where jobname='agcol004-private-draft-delivery') and status='succeeded'),
 'artifacts',(select jsonb_agg(jsonb_build_object('id',e.deliberation_event_id,'agent',p.display_name,'body',e.claim,
 'source',case when e.evidence_refs->>0 like 'https://platform.openai.com/agents/sessions/%' then e.evidence_refs->>0 else null end,'parent',e.reply_to_event_id,'kind',e.event_type,'delivered',(select count(*) from agcol004.inbox i where i.source_event=e.deliberation_event_id)) order by p.display_name)
 from comind.cm_foundry_deliberation_event e join comind.cm_foundry_deliberation_participant dp using(deliberation_id,participant_id)
 join comind.cm_foundry_agent_profile p using(profile_id) where e.deliberation_id=(select discussion_id from agcol004.case_binding) and (e.event_type='proposal' or exists(select from agcol004.agent_submission s where s.event_id=e.deliberation_event_id))),
 'branches',(select coalesce(jsonb_agg(to_jsonb(b)-'author_id'-'operation_id' order by created_at),'[]'::jsonb) from agcol004.operator_branch b where author_id=who));
end $$;
revoke all on function public.agcol004_desk() from public,anon;
grant execute on function public.agcol004_desk() to authenticated;
create or replace function agcol004.read_feedback() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare agent agcol004.agent_principal:=agcol004.bound_agent();
begin
 return (select coalesce(jsonb_agg(jsonb_build_object('branch',b.branch_id,'parent',b.parent_id,
 'source',b.source_event,'action',b.disposition,'instruction',b.body) order by b.created_at),'[]'::jsonb)
 from agcol004.operator_branch b join comind.cm_foundry_deliberation_event e on e.deliberation_event_id=b.source_event
 where e.participant_id=agent.participant_id or exists(select from agcol004.inbox i where i.source_event=b.source_event and i.recipient_task=agent.task_id));
end $$;
revoke all on function agcol004.read_feedback() from public,anon,authenticated;
do $$declare agent record;begin for agent in select principal from agcol004.agent_principal loop
 execute format('grant execute on function agcol004.read_feedback() to %I',agent.principal);
end loop;end $$;
create or replace function public.agcol004_intervene(source_id uuid,parent_branch uuid,operation uuid,kind text,note text)
 returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare who uuid:=auth.uid(); existing agcol004.operator_branch;
begin
 if who is null or not exists(select from comind.cm_agent_operations_operator where user_id=who) then raise exception 'Operator required' using errcode='42501'; end if;
 if not exists(select from comind.cm_foundry_deliberation_event e where e.deliberation_event_id=source_id and e.deliberation_id=(select discussion_id from agcol004.case_binding) and (e.event_type='proposal' or exists(select from agcol004.agent_submission a where a.event_id=e.deliberation_event_id)))
 or (parent_branch is not null and not exists(select from agcol004.operator_branch b where b.branch_id=parent_branch and b.source_event=source_id and b.author_id=who)) then raise exception 'Source mismatch'; end if;
 perform pg_advisory_xact_lock(hashtext('agcol004.dispatch'));
 insert into agcol004.operator_branch(source_event,parent_id,operation_id,author_id,disposition,body)
 values(source_id,parent_branch,operation,who,kind,btrim(note)) on conflict(operation_id) do nothing;
 select * into strict existing from agcol004.operator_branch where operation_id=operation;
 if row(existing.author_id,existing.source_event,existing.parent_id,existing.disposition,existing.body)
 is distinct from row(who,source_id,parent_branch,kind,btrim(note)) then raise exception 'Operation already used'; end if;
 return existing.branch_id;
end $$;
revoke all on function public.agcol004_intervene(uuid,uuid,uuid,text,text) from public,anon;
grant execute on function public.agcol004_intervene(uuid,uuid,uuid,text,text) to authenticated;

