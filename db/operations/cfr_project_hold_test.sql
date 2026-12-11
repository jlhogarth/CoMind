-- CFR-002E, Test only. Run as the database owner in one transaction.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '45s';
do $$
begin
 if current_setting('server_version_num')::int/10000 <> 17 or
    not exists(select from comind.cm_project where project_code='COMIND'
      and project_id='8ac9fab3-35df-48fb-b1df-95285fee9dc0') then
   raise exception 'Test prerequisites missing';
 end if;
end $$;

insert into comind.cm_retention_policy(name,description,rules)
values('cfr_project_exact_v1','Indefinite CoMind project evidence hold. Review windows do not expire evidence.',
 '{"review_hours":24,"overlap_window_hours":48,"destructive_pruning_enabled":false,"summary_is_not_source_evidence":true,"expiry":null}'::jsonb)
on conflict(name) do nothing;

create table if not exists comind.cm_cfr_project_hold (
 kind text not null check(kind in ('conversation','message','event','checkpoint','archive')),
 source_key text not null,
 digest bytea not null check(octet_length(digest)=32),
 policy_id uuid not null references comind.cm_retention_policy(rp_id) on delete restrict,
 conv_id uuid references comind.cm_conversation(conv_id) on delete restrict,
 event_id uuid references comind.cm_conversation_capture_event(capture_event_id) on delete restrict,
 checkpoint uuid references comind.cm_conversation_recovery_checkpoint(checkpoint_id) on delete restrict,
 archive_import uuid, archive_thread text,
 foreign key(archive_import,archive_thread) references comind.cm_archive_conversation_observation(import_id,source_conversation_id) on delete restrict,
 -- Preserve mutable source versions only. Immutable sources stay in place.
 version_record jsonb,
 held_at timestamptz not null default clock_timestamp(),
 primary key(kind,source_key,digest),
 check ((kind in ('message','conversation')) = (version_record is not null)),
 check ((kind='archive') = (archive_import is not null and archive_thread is not null)),
 check ((kind='event') = (event_id is not null)),
 check ((kind='checkpoint') = (checkpoint is not null))
);
create index if not exists cfr_hold_conv_idx on comind.cm_cfr_project_hold(conv_id);
create index if not exists cfr_hold_event_idx on comind.cm_cfr_project_hold(event_id);
create index if not exists cfr_hold_cp_idx on comind.cm_cfr_project_hold(checkpoint);
create index if not exists cfr_hold_arc_idx on comind.cm_cfr_project_hold(archive_import,archive_thread);
create index if not exists cfr_hold_policy_idx on comind.cm_cfr_project_hold(policy_id);
create table if not exists comind.cm_cfr_project_review(
 reviewed_at timestamptz primary key, report jsonb not null
);
alter table comind.cm_cfr_project_hold enable row level security;
alter table comind.cm_cfr_project_review enable row level security;
revoke all on comind.cm_cfr_project_hold,comind.cm_cfr_project_review from public,anon,authenticated,service_role;

create or replace function comind.cm_cfr_preserve_hold() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
 raise exception 'CFR project evidence is append-only';
end $$;
revoke all on function comind.cm_cfr_preserve_hold() from public,anon,authenticated,service_role;
create or replace trigger cfr_keep_hold before update or delete or truncate on comind.cm_cfr_project_hold
 for each statement execute function comind.cm_cfr_preserve_hold();
create or replace trigger cfr_keep_review before update or delete or truncate on comind.cm_cfr_project_review
 for each statement execute function comind.cm_cfr_preserve_hold();

-- Return private identifiers and decision codes only. Scope every observation
-- to the certified snapshot. An unresolved or withdrawn binding blocks promotion.
create or replace function comind.cm_cfr_classify_archive()
returns table(tid text, disposition text)
language sql stable security invoker set search_path=pg_catalog as $$
 with bindings as (
   select e.external_conversation_id tid,
     bool_or(e.event_type='bound' and p.project_key='COMIND' and
       p.canonical_project_id='8ac9fab3-35df-48fb-b1df-95285fee9dc0') ours,
     bool_or(e.event_type='bound' and (p.project_key is distinct from 'COMIND' or
       p.canonical_project_id is distinct from '8ac9fab3-35df-48fb-b1df-95285fee9dc0')) other
   from comind_pm.pm_lane_conversation_binding_events e
   left join comind_pm.pm_work_items w on w.id=e.work_item_id
   left join comind_pm.pm_projects p on p.id=w.project_id
   where e.execution_surface='chatgpt' and nullif(btrim(e.external_conversation_id),'') is not null
     and not exists(select from comind_pm.pm_lane_conversation_binding_events x where x.supersedes_event_id=e.id)
   group by 1
 ), certified as materialized (
   select distinct a.source_conversation_id tid,a.import_id,a.title
   from comind.cm_archive_snapshot_conversation s
   join comind.cm_conversation_history_baseline h using(import_id)
   join comind.cm_archive_import i using(import_id)
   join comind.cm_archive_conversation_observation a on a.import_id=s.observation_import_id
     and a.source_conversation_id=s.source_conversation_id
   where h.source_kind='native_openai_export' and h.certified_at is not null and i.status='PASS' and s.present
 ), hints as (
   select c.tid,bool_or(c.title ~* '\m(comind|(CFR|NCAP|CHIST|DFG|AED|GER|GOV|DRB)-[0-9A-Z]+)\M') title_hint,
    bool_or(n.raw_node #>> '{message,content,parts}' ~* 'https://github[.]com/jlhogarth/comind/(issues|pull)/[0-9]+\M') repo_hint
   from certified c left join comind.cm_archive_node_observation n
    on n.source_conversation_id=c.tid and n.import_id=c.import_id and n.role='user'
   group by 1
 )
 select coalesce(b.tid,h.tid), case
    when b.ours and b.other then 'conflict'
    when b.ours and h.tid is null then 'missing'
    when b.ours then 'associated'
    when b.tid is not null then 'excluded'
    when h.repo_hint then 'user_reference'
    when h.title_hint then 'title_only'
    else 'unassigned' end
 from bindings b full join hints h using(tid)
$$;
revoke all on function comind.cm_cfr_classify_archive() from public,anon,authenticated,service_role;

create or replace function comind.cm_cfr_review_project() returns jsonb
language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare
 project constant uuid := '8ac9fab3-35df-48fb-b1df-95285fee9dc0';
 stamp timestamptz := clock_timestamp();
 policy uuid;
 result jsonb;
begin
 if not pg_try_advisory_xact_lock(638,48) then raise exception 'review already running'; end if;
 select rp_id into strict policy from comind.cm_retention_policy
 where name='cfr_project_exact_v1' and rules::jsonb @>
 '{"review_hours":24,"overlap_window_hours":48,"destructive_pruning_enabled":false,"summary_is_not_source_evidence":true,"expiry":null}'::jsonb;
 -- Reconcile all scoped records, even when a late import predates both windows.
 with live as materialized (
   select c.* from comind.cm_conversation c where c.project_id=project
     and c.source in ('live','native_chatgpt_live','cfr_visible_relay')
 ), classes as materialized (
   select * from comind.cm_cfr_classify_archive()
 ), bound as materialized (
   select tid from classes where disposition in ('associated','missing')
 ), archives as materialized (
   select distinct a.import_id,a.source_conversation_id,a.raw_source_hash,
    a.topology_hash,a.node_count,a.message_count, a.updated_at,
    map_size.n mapped, nodes.n observed, nodes.msgs
   from bound b join comind.cm_archive_snapshot_conversation s on s.source_conversation_id=b.tid and s.present
   join comind.cm_conversation_history_baseline h on h.import_id=s.import_id and h.certified_at is not null and h.source_kind='native_openai_export'
   join comind.cm_archive_import i on i.import_id=h.import_id and i.status='PASS'
   join comind.cm_archive_conversation_observation a on a.import_id=s.observation_import_id and a.source_conversation_id=b.tid
   cross join lateral (select count(*) n from jsonb_object_keys(a.raw_conversation->'mapping')) map_size
   cross join lateral (select count(*) n,count(n.source_message_id) msgs
      from comind.cm_archive_node_observation n where n.import_id=a.import_id and n.source_conversation_id=a.source_conversation_id) nodes
 ), events as materialized (
   select e.* from comind.cm_conversation_capture_event e join live using(conv_id)
 ), messages as materialized (
   select m.*,coalesce((select jsonb_agg(to_jsonb(t) order by t.attach_id) from comind.cm_message_attachment t where t.msg_id=m.msg_id),'[]') as attachment_refs
   from comind.cm_message m join live using(conv_id)
 ), activity as (
   select conv_id::text thread, captured_at at_time from events
   union all select conv_id::text,created_at from messages
   union all select a.source_conversation_id,n.created_at from archives a
     join comind.cm_archive_node_observation n using(import_id,source_conversation_id)
     where n.source_message_id is not null
 ), recent as (
   select thread,min(at_time) first_at,max(at_time) last_at from activity
   where at_time>stamp-interval '48 hours' and at_time<=stamp group by thread
 ), evidence(kind,k,conv,ev,cp,imp,tid,record) as (
   select 'conversation',conv_id::text,conv_id,null::uuid,null::uuid,null::uuid,null::text,to_jsonb(l) from live l
   union all select 'message',msg_id::text,conv_id,null,null,null,null,to_jsonb(m) from messages m
   union all select 'event',capture_event_id::text,conv_id,capture_event_id,null,null,null,to_jsonb(e) from events e
   union all select 'checkpoint',checkpoint_id::text,conv_id,null,checkpoint_id,null,null,to_jsonb(c)
     from comind.cm_conversation_recovery_checkpoint c join live using(conv_id)
   union all select 'archive',import_id::text||'/'||source_conversation_id,null,null,null,import_id,source_conversation_id,to_jsonb(a) from archives a
 ), added as (
   insert into comind.cm_cfr_project_hold(kind,source_key,digest,policy_id,conv_id,event_id,checkpoint,archive_import,archive_thread,version_record)
   select kind,k,sha256(convert_to(record::text,'UTF8')),policy,conv,ev,cp,imp,tid,
     case when kind in ('conversation','message') then record end from evidence
   on conflict do nothing returning kind
 )
 select jsonb_build_object(
   'window_start',stamp-interval '48 hours','window_end',stamp,
   'new_holds',(select count(*) from added),
   'project_threads',(select count(*) from live where source<>'cfr_visible_relay'),
   'partial_relay_batches',(select count(*) from live where source='cfr_visible_relay'),
   'partial_relay_items',(select count(*) from messages m join live l using(conv_id) where l.source='cfr_visible_relay'),
   'nonrelay_events_48h',(select count(*) from events e join live l using(conv_id)
     where l.source<>'cfr_visible_relay' and e.captured_at>stamp-interval '48 hours' and e.captured_at<=stamp),
   'project_messages',(select count(*) from messages),
   'events',(select count(*) from events),
   'active_threads_24h',(select count(*) from recent where last_at>stamp-interval '24 hours'),
   'active_threads_48h',(select count(*) from recent),
   'spanning_24h',(select count(*) from recent where last_at-first_at>=interval '24 hours'),
   'last_activity',(select max(at_time) from activity),
   'events_24h',(select count(*) from events where captured_at>stamp-interval '24 hours' and captured_at<=stamp),
   'events_48h',(select count(*) from events where captured_at>stamp-interval '48 hours' and captured_at<=stamp),
   'messages_48h',(select count(*) from messages where created_at>stamp-interval '48 hours' and created_at<=stamp),
   'no_recent_activity',not exists(select from recent),
   'sequence_gaps',(select count(*) from (select conv_id from events group by conv_id
     having min(sequence_no)<>1 or count(distinct sequence_no)<>max(sequence_no) or count(*)<>count(distinct sequence_no)) g),
   'incomplete_generations',(select count(*) from comind.cm_assistant_generation g join live using(conv_id) where g.status<>'completed'),
   'classification',(select jsonb_object_agg(disposition,n) from (select disposition,count(*) n from classes group by 1) counts),
   'bound_threads',(select count(*) from bound),
   'missing_archive_threads',(select count(*) from bound b where not exists(select from archives a where a.source_conversation_id=b.tid)),
   'archive_versions',(select count(*) from archives),
   'archive_nodes',(select coalesce(sum(observed),0) from archives),
   'archive_messages',(select coalesce(sum(msgs),0) from archives),
   'unbound_archive_candidates',(select count(distinct s.source_conversation_id)
     from comind.cm_archive_snapshot_conversation s join comind.cm_conversation_history_baseline h using(import_id)
     where s.present and h.source_kind='native_openai_export'
       and not exists(select from bound b where b.tid=s.source_conversation_id)),
   -- Discovery only. Never copy a candidate's title or text into the report.
   'unbound_title_candidates',(select count(distinct s.source_conversation_id)
     from comind.cm_archive_snapshot_conversation s join comind.cm_conversation_history_baseline h using(import_id)
     join comind.cm_archive_conversation_observation a on a.import_id=s.observation_import_id
       and a.source_conversation_id=s.source_conversation_id
     where s.present and h.source_kind='native_openai_export'
       and not exists(select from bound b where b.tid=s.source_conversation_id)
       and a.title ~* '\m(comind|(CFR|NCAP|CHIST|DFG|AED|GER|GOV|DRB)-[0-9A-Z]+)\M'),
   'archive_mismatches',(select count(*) from archives where mapped<>node_count or observed<>node_count or msgs<>message_count),
   'last_certification',(select max(certified_at) from comind.cm_conversation_history_baseline where source_kind='native_openai_export'),
   'native_chatgpt_stream_verified',false
 ) into result;
 insert into comind.cm_cfr_project_review values(stamp,result);
 return result;
end $$;
revoke all on function comind.cm_cfr_review_project() from public,anon,authenticated,service_role;
commit;
