-- Isolated fixture only
do $$
declare a jsonb;
begin
 a:=comind.cm_cfr_review_project();
 if a->>'unbound_title_candidates'<>'1' or a->>'sequence_gaps'<>'1' or a->>'archive_versions'<>'1' or a->>'archive_nodes'<>'3'
    or a->>'spanning_24h'<>'1' or a->>'project_threads'<>'1' or a->>'new_holds'<>'5'
    or (select archive_thread from comind.cm_cfr_project_hold where kind='archive')<>'branch'
 then raise exception 'Initial scope, branch or gap failure %',a; end if;
 update comind.cm_message set content='revised';
 insert into comind.cm_conversation_capture_event(conv_id,sequence_no,captured_at)
 select conv_id,2,now()-interval '10 days' from comind.cm_message;
 a:=comind.cm_cfr_review_project();
 if a->>'new_holds'<>'2' or a->>'sequence_gaps'<>'0' or a->>'events_48h'<>'2'
    or not exists(select from comind.cm_cfr_project_hold where version_record->>'content'=E'verbatim Ω\n🤯')
 then raise exception 'Late arrival or revision lost %',a; end if;
 begin
   delete from comind.cm_conversation_capture_event;
   raise exception 'Lost source protection';
 exception when foreign_key_violation then null; end;
 begin
   delete from comind.cm_archive_conversation_observation;
   raise exception 'Lost archive protection';
 exception when foreign_key_violation then null; end;
 if comind.cm_cfr_review_project()->>'new_holds'<>'0' then raise exception 'Duplicate'; end if;
end $$;
