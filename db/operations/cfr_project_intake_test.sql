-- CFR-638. Protected Test only. No app grants, policy edits or elevated execution.
begin;
set local lock_timeout='3s';
set local statement_timeout='40s';
do $$
begin
 if current_setting('server_version_num')::int/10000<>17 or not exists(
   select from comind.cm_project where project_code='COMIND'
    and project_id='8ac9fab3-35df-48fb-b1df-95285fee9dc0'
 ) or not exists(select from comind.cm_retention_policy where name='cfr_project_exact_v1')
 then raise exception 'Expected Test project and installed retention policy'; end if;
end $$;

-- The owner can revise a row between reviews. Record both sides at write time.
-- Ordinary app roles never acquire hold-table access. Append-only app writes
-- retain their original CFR events and use the existing daily reconciliation.
create or replace function comind.cm_cfr_hold_write() returns trigger
language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare
 v jsonb;
 versions jsonb[];
 cid uuid;
 pid uuid;
 k text;
 ref text;
begin
 if current_user<>'postgres' then return null; end if;
 versions:=case tg_op when 'INSERT' then array[to_jsonb(new)]
             when 'DELETE' then array[to_jsonb(old)]
             else array[to_jsonb(old),to_jsonb(new)] end;
 foreach v in array versions loop
   cid:=(v->>'conv_id')::uuid;
   if not exists(select from comind.cm_conversation c where c.conv_id=cid
     and c.project_id='8ac9fab3-35df-48fb-b1df-95285fee9dc0'
     and c.source in ('live','native_chatgpt_live','cfr_visible_relay')) then continue; end if;
   select rp_id into strict pid from comind.cm_retention_policy where name='cfr_project_exact_v1'
     and rules::jsonb @> '{"destructive_pruning_enabled":false,"expiry":null}'::jsonb;
   case tg_table_name
    when 'cm_message' then
      k:='message'; ref:=v->>'msg_id';
      v:=v||jsonb_build_object('attachment_refs',coalesce(
       (select jsonb_agg(to_jsonb(a) order by a.attach_id) from comind.cm_message_attachment a
         where a.msg_id=ref::uuid),'[]'::jsonb));
    when 'cm_conversation_capture_event' then k:='event'; ref:=v->>'capture_event_id';
    when 'cm_conversation_recovery_checkpoint' then k:='checkpoint'; ref:=v->>'checkpoint_id';
    else raise exception 'Unexpected capture source';
   end case;
   insert into comind.cm_cfr_project_hold(kind,source_key,digest,policy_id,conv_id,event_id,checkpoint,version_record)
   values(k,ref,sha256(convert_to(v::text,'UTF8')),pid,cid,
     case when k='event' then ref::uuid end,case when k='checkpoint' then ref::uuid end,
     case when k='message' then v end) on conflict do nothing;
 end loop;
 return null;
end $$;
revoke all on function comind.cm_cfr_hold_write() from public,anon,authenticated,service_role;
create or replace trigger cfr_hold_message after insert or update or delete on comind.cm_message
 for each row execute function comind.cm_cfr_hold_write();
create or replace trigger cfr_hold_event after insert on comind.cm_conversation_capture_event
 for each row execute function comind.cm_cfr_hold_write();
create or replace trigger cfr_hold_checkpoint after insert on comind.cm_conversation_recovery_checkpoint
 for each row execute function comind.cm_cfr_hold_write();

-- Owner relay for text explicitly available to the operator. The batch UUID
-- identifies a local capture, never a provider conversation. No inferred IDs.
create or replace function comind.cm_cfr_relay_visible(
 p_batch uuid,p_position bigint,p_role text,p_text text,p_sha256 text)
returns jsonb language plpgsql security invoker set search_path=pg_catalog set timezone='UTC' as $$
declare
 project constant uuid:='8ac9fab3-35df-48fb-b1df-95285fee9dc0';
 src constant text:='cfr_visible_relay';
 ext text:='cfr:visible:'||p_batch::text;
 ref text:='item:'||p_position::text;
 meta jsonb;
 cid uuid;
 mid uuid;
 actor uuid;
 org uuid;
 n bigint;
 prior comind.cm_conversation_capture_event%rowtype;
 duplicate boolean:=false;
begin
 if current_user<>'postgres' or p_batch is null or p_position is null or p_position<1
   or p_role is null or p_role not in ('user','assistant') or nullif(p_text,'') is null
   or octet_length(p_text)>1048576
   or p_sha256 is distinct from encode(sha256(convert_to(p_text,'UTF8')),'hex')
 then raise exception 'Rejected role, position, size or digest'; end if;
 perform pg_advisory_xact_lock(638,hashtext(ext));
 select p.created_by,p.org_id into strict actor,org from comind.cm_project p
 join comind.cm_actor a on a.actor_id=p.created_by and a.org_id=p.org_id
 where p.project_id=project and p.project_code='COMIND' and a.kind='person';
 select count(*) into n from comind.cm_conversation where external_ref=ext;
 if n=0 then
   if p_position<>1 then raise exception 'Missing first item'; end if;
   insert into comind.cm_conversation(org_id,project_id,owner_actor_id,source,title,external_ref,metadata)
    values(org,project,actor,src,'CoMind visible discussion excerpt',ext,
     '{"complete":false,"native_export":false,"origin":"operator_relay","times":"ingest_only"}')
    returning conv_id into cid;
 else
   if n<>1 then raise exception 'Ambiguous capture'; end if;
   select conv_id into strict cid from comind.cm_conversation where external_ref=ext
    and project_id=project and org_id=org and owner_actor_id=actor and source=src for update;
 end if;
 select * into prior from comind.cm_conversation_capture_event where conv_id=cid
    and source_system=src and source_event_ref=ref;
 if found then
   if prior.role is distinct from p_role or prior.content_delta is distinct from p_text
     or prior.sequence_no<>p_position then raise exception 'Conflicting replay'; end if;
   mid:=prior.msg_id; duplicate:=true;
 else
   select count(*) into n from comind.cm_conversation_capture_event where conv_id=cid;
   if n+1<>p_position then raise exception 'Missing or reordered item'; end if;
   meta:=jsonb_build_object('relay_batch',p_batch,'position',p_position,'text_sha256',p_sha256,
       'origin','operator_relay','native_export',false,'complete',false);
   if p_role='user' then
     mid:=comind.cm_capture_user_message(cid,p_text,src,ref,meta,meta);
   else
     insert into comind.cm_message(conv_id,role,content,meta) values(cid,p_role,p_text,meta) returning msg_id into mid;
     perform comind.cm_record_conversation_capture_event(p_conv_id=>cid,p_event_type=>'assistant_message_observed',
       p_role=>p_role,p_content_delta=>p_text,p_msg_id=>mid,p_source_system=>src,p_source_event_ref=>ref,p_raw_payload=>meta);
   end if;
 end if;
 if not exists(
   select from comind.cm_conversation_capture_event e
   join comind.cm_cfr_project_hold h on h.event_id=e.capture_event_id and h.conv_id=cid
   join comind.cm_cfr_project_hold m on m.kind='message' and m.source_key=mid::text and m.conv_id=cid
   where e.conv_id=cid and e.msg_id=mid and e.sequence_no=p_position and e.role=p_role
     and e.source_system=src and e.source_event_ref=ref and e.content_delta=p_text
     and m.version_record->>'content'=p_text and m.version_record->>'role'=p_role
 ) then raise exception 'No exact paired receipt'; end if;
 return jsonb_build_object('position',p_position,'duplicate',duplicate,'sha256',p_sha256);
end $$;
revoke all on function comind.cm_cfr_relay_visible(uuid,bigint,text,text,text) from public,anon,authenticated,service_role;
commit;
