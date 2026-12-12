-- Install after hold and intake in protected Test. No elevated functions.
begin;
set local lock_timeout='3s';
do $$
begin
 if current_setting('server_version_num')::int/10000<>17 or not exists(
   select from comind.cm_project where project_code='COMIND'
     and project_id='8ac9fab3-35df-48fb-b1df-95285fee9dc0')
 then raise exception 'Test prerequisites missing'; end if;
end $$;
create or replace function comind.cm_cfr_sweep_live() returns integer
language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare pid uuid; added integer;
begin
 if not pg_try_advisory_xact_lock(638,48) then return -1; end if;
 select rp_id into strict pid from comind.cm_retention_policy
 where name='cfr_project_exact_v1' and rules::jsonb @>
 '{"destructive_pruning_enabled":false,"expiry":null}'::jsonb;
 -- Revisit missing inputs without relying on a clock or a high water mark.
 -- The daily review also reconciles attachment changes and prior versions.
 with live as materialized (
   select * from comind.cm_conversation where project_id='8ac9fab3-35df-48fb-b1df-95285fee9dc0'
     and source in ('live','native_chatgpt_live','cfr_visible_relay')
 ), missing(kind,k,cid,ev,cp,v) as (
   select 'conversation',c.conv_id::text,c.conv_id,null::uuid,null::uuid,to_jsonb(c) from live c
   where not exists(select from comind.cm_cfr_project_hold h where h.kind='conversation' and h.source_key=c.conv_id::text)
   union all
   select 'message',m.msg_id::text,m.conv_id,null,null,to_jsonb(m)||jsonb_build_object('attachment_refs',
     coalesce((select jsonb_agg(to_jsonb(t) order by t.attach_id) from comind.cm_message_attachment t where t.msg_id=m.msg_id),'[]'::jsonb))
   from comind.cm_message m join live using(conv_id)
   where not exists(select from comind.cm_cfr_project_hold h where h.kind='message' and h.source_key=m.msg_id::text)
   union all
   select 'event',e.capture_event_id::text,e.conv_id,e.capture_event_id,null,to_jsonb(e)
   from comind.cm_conversation_capture_event e join live using(conv_id)
   where not exists(select from comind.cm_cfr_project_hold h where h.event_id=e.capture_event_id)
   union all
   select 'checkpoint',r.checkpoint_id::text,r.conv_id,null,r.checkpoint_id,to_jsonb(r)
   from comind.cm_conversation_recovery_checkpoint r join live using(conv_id)
   where not exists(select from comind.cm_cfr_project_hold h where h.checkpoint=r.checkpoint_id)
 )
 insert into comind.cm_cfr_project_hold(kind,source_key,digest,policy_id,conv_id,event_id,checkpoint,version_record)
 select kind,k,sha256(convert_to(v::text,'UTF8')),pid,cid,ev,cp,case when kind in ('conversation','message') then v end
 from missing on conflict do nothing;
 get diagnostics added=row_count;
 return added;
end $$;
revoke all on function comind.cm_cfr_sweep_live() from public,anon,authenticated,service_role;
commit;
