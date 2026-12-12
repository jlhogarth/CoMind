-- Isolated fixture only
begin;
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
commit;
begin;
do $$
declare link jsonb:='{"message":{"content":{"parts":["https://github.com/jlhogarth/CoMind/pull/639"]}}}';
begin
 update comind.cm_archive_node_observation set role='assistant',raw_node=link;
 if (select disposition from comind.cm_cfr_classify_archive() where tid='private') is distinct from 'title_only'
 then raise exception 'Assistant promoted'; end if;
 update comind.cm_archive_node_observation set role='user';
 if (select disposition from comind.cm_cfr_classify_archive() where tid='private') is distinct from 'user_reference'
 or (select disposition from comind.cm_cfr_classify_archive() where tid='retired') is distinct from 'excluded'
 then raise exception 'Candidate/retirement failure'; end if;
 insert into comind_pm.pm_projects values(2,gen_random_uuid(),'OTHER');
 insert into comind_pm.pm_work_items values(2,2);
 insert into comind_pm.pm_lane_conversation_binding_events values
   (4,2,'branch','bound','chatgpt',null),(5,1,'absent','bound','chatgpt',null);
 if (select disposition from comind.cm_cfr_classify_archive() where tid='branch') is distinct from 'conflict'
 or (comind.cm_cfr_review_project()->>'missing_archive_threads')<>'1'
 or exists(select from comind.cm_cfr_project_hold where archive_thread='private')
 then raise exception 'Scope conflict, absent or unsafe promotion'; end if;
end $$;
rollback;
begin;
do $$
begin
 insert into comind.cm_conversation(project_id,source) select project_id,'live' from comind.cm_project;
 insert into comind.cm_message(conv_id,content,created_at)
 select c.conv_id,'late',now()-interval '8 days' from comind.cm_conversation c
 join comind.cm_project using(project_id) where not exists(select from comind.cm_message m where m.conv_id=c.conv_id);
 if comind.cm_cfr_sweep_live()<>2 then raise exception 'Late intake'; end if;
 if comind.cm_cfr_sweep_live()<>0 then raise exception 'Duplicate intake'; end if;
 if comind.cm_cfr_review_project()->>'new_holds'<>'0' then raise exception 'Review digest mismatch'; end if;
end $$;
rollback;
