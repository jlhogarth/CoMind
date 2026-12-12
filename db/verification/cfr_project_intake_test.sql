-- In canonical Test only. No persistent fixture or raw transcript output.
begin;
set local statement_timeout='30s';
do $$
declare
 b uuid:=gen_random_uuid();
 body text:=E'First line\n  second Ω 🤯  ';
 d text:=encode(sha256(convert_to(body,'UTF8')),'hex');
 change text:='revision';
 cd text:=encode(sha256(convert_to(change,'UTF8')),'hex');
 cid uuid;
 mid uuid;
 x jsonb;
 gid uuid; cp uuid;
begin
 if exists(select from unnest(array['anon','authenticated','service_role']) r
   where has_function_privilege(r,'comind.cm_cfr_relay_visible(uuid,bigint,text,text,text)','EXECUTE')
    or has_function_privilege(r,'comind.cm_cfr_hold_write()','EXECUTE'))
 then raise exception 'Unexpected role privilege'; end if;
 perform comind.cm_cfr_relay_visible(b,1,'user',body,d);
 x:=comind.cm_cfr_relay_visible(b,1,'user',body,d);
 if x->>'duplicate'<>'true' then raise exception 'Replay created a duplicate'; end if;
 begin
   perform comind.cm_cfr_relay_visible(b,1,'user',change,cd);
   raise exception 'Conflict accepted';
 exception when raise_exception then if sqlerrm<>'Conflicting replay' then raise; end if; end;
 begin
   perform comind.cm_cfr_relay_visible(b,3,'assistant',body,d);
   raise exception 'Gap accepted';
 exception when raise_exception then if sqlerrm<>'Missing or reordered item' then raise; end if; end;
 begin
   perform comind.cm_cfr_relay_visible(b,2,'assistant',body,cd);
   raise exception 'Digest mismatch accepted';
 exception when raise_exception then if sqlerrm<>'Rejected role, position, size or digest' then raise; end if; end;
 select conv_id into strict cid from comind.cm_conversation where external_ref='cfr:visible:'||b::text;
 begin
   perform comind.cm_cfr_relay_visible(b,2,'assistant',change,cd);
   raise exception 'simulated application abort';
 exception when raise_exception then if sqlerrm<>'simulated application abort' then raise; end if; end;
 if (select count(*) from comind.cm_cfr_project_hold where conv_id=cid)<>2 then raise exception 'Partial commit'; end if;
 perform comind.cm_cfr_relay_visible(b,2,'assistant',body,d);
 select msg_id into strict mid from comind.cm_message where conv_id=cid and role='assistant';
 update comind.cm_message set content=change where msg_id=mid;
 update comind.cm_message set content=body where msg_id=mid;
 if (select count(*) from comind.cm_cfr_project_hold where conv_id=cid and kind='message')<>3
 or not exists(select from comind.cm_cfr_project_hold where conv_id=cid and source_key=mid::text and version_record->>'content'=change)
 then raise exception 'Intermediate revision missed'; end if;
 if (select count(*) from comind.cm_cfr_project_hold where conv_id=cid and kind='event')<>2
 then raise exception 'Event mismatch'; end if;
 perform comind.cm_cfr_review_project();
 if (select count(*) from comind.cm_cfr_project_hold where conv_id=cid)<>6 then raise exception 'Review disagreement'; end if;
 -- Refuse a source that changed after its initial write.
 begin
   update comind.cm_conversation set source='cfr_test' where conv_id=cid;
   perform comind.cm_cfr_relay_visible(b,3,'assistant',body,d);
   raise exception 'Source substitution accepted';
 exception when no_data_found then null; end;
 -- Real CFR functions, synthetic inputs, no calls to an inference provider.
 insert into comind.cm_conversation(project_id,source,title)
 values('8ac9fab3-35df-48fb-b1df-95285fee9dc0','live','CFR rolled back turn') returning conv_id into cid;
 mid:=comind.cm_capture_user_message(cid,'fixture','cfr_638_test','u');
 gid:=comind.cm_start_assistant_generation(cid,mid,'synthetic','fixture','cfr_638_test','start','{}');
 perform comind.cm_append_assistant_delta(gid,'prefix','cfr_638_test','d1','{}');
 perform comind.cm_append_assistant_delta(gid,' 🧭','cfr_638_test','d2','{}');
 perform comind.cm_interrupt_assistant_generation(gid,'client_disconnect','cfr_638_test','end','{}');
 cp:=comind.cm_create_recovery_checkpoint(cid,gid,'interrupted');
 if not exists(select from comind.cm_conversation_recovery_checkpoint r
   join comind.cm_cfr_project_hold h on h.checkpoint=r.checkpoint_id
   where r.checkpoint_id=cp and r.partial_assistant_content='prefix 🧭')
   or (select count(*) from comind.cm_cfr_project_hold where kind='event' and conv_id=cid)<>5
 then raise exception 'Interrupted turn was not captured'; end if;
end $$;
select 'intake verification passed' result;
rollback;
