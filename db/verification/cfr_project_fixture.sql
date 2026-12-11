-- Synthetic data for the isolated project replay.
insert into comind_pm.pm_projects select 1,project_id,project_code from comind.cm_project;
insert into comind_pm.pm_work_items values(1,1);
insert into comind_pm.pm_lane_conversation_binding_events values
 (1,1,'branch','bound','chatgpt',null),(2,1,'retired','bound','chatgpt',null),(3,1,'retired','retired','chatgpt',2);
insert into comind.cm_archive_import(status) values ('PASS');
insert into comind.cm_conversation_history_baseline select import_id,'native_openai_export',now() from comind.cm_archive_import;
insert into comind.cm_archive_snapshot_conversation select import_id,import_id,k,true from comind.cm_archive_import,unnest(array['branch','retired','private']) k;
insert into comind.cm_archive_conversation_observation(import_id,source_conversation_id,raw_source_hash,topology_hash,node_count,message_count,updated_at,raw_conversation) select import_id,source_conversation_id,'fixture','tree',3,3,now(),
 '{"mapping":{"root":{},"left":{"parent":"root"},"right":{"parent":"root"}}}' from comind.cm_archive_snapshot_conversation;
insert into comind.cm_archive_node_observation(import_id,source_conversation_id,source_message_id,created_at) select import_id,source_conversation_id,k,now()-interval '5 days'
 from comind.cm_archive_conversation_observation,unnest(array['root','left','right']) k;
insert into comind.cm_conversation(project_id,source) select project_id,'live' from comind.cm_project;
insert into comind.cm_message(conv_id,content,created_at) select conv_id,E'verbatim Ω\n🤯',now()-interval '26 hours' from comind.cm_conversation;
insert into comind.cm_conversation_capture_event(conv_id,sequence_no,captured_at)
 select conv_id,k,now() from comind.cm_conversation,unnest(array[1,3]) k;
insert into comind.cm_conversation(project_id,source) values(gen_random_uuid(),'live');
update comind.cm_archive_conversation_observation set title='CoMind private candidate' where source_conversation_id='private';
