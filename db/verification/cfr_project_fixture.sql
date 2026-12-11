-- Synthetic isolated empty PostgreSQL 17 only. Never run on a hosted schema.
create schema comind;
create schema comind_pm;
create role anon;
create role authenticated;
create role service_role;
create table comind.cm_project(project_id uuid primary key,project_code text);
insert into comind.cm_project values('8ac9fab3-35df-48fb-b1df-95285fee9dc0','COMIND');
create table comind.cm_retention_policy(rp_id uuid primary key default gen_random_uuid(), name text unique, description text,rules jsonb);
create table comind.cm_conversation(conv_id uuid primary key default gen_random_uuid(),project_id uuid,source text);
create table comind.cm_message(msg_id uuid primary key default gen_random_uuid(),conv_id uuid,content text, created_at timestamptz);
create table comind.cm_message_attachment(attach_id uuid,msg_id uuid);
create table comind.cm_conversation_capture_event(capture_event_id uuid primary key default gen_random_uuid(),conv_id uuid,sequence_no bigint,captured_at timestamptz);
create table comind.cm_assistant_generation(conv_id uuid,status text);
create table comind.cm_conversation_recovery_checkpoint(checkpoint_id uuid primary key,conv_id uuid);
create table comind.cm_archive_conversation_observation(import_id uuid,source_conversation_id text,raw_source_hash text,topology_hash text,node_count int,message_count int,updated_at timestamptz,raw_conversation jsonb,primary key(import_id,source_conversation_id));
create table comind.cm_archive_node_observation(import_id uuid,source_conversation_id text,source_message_id text,created_at timestamptz);
create table comind.cm_archive_import(import_id uuid default gen_random_uuid(),status text);
create table comind.cm_archive_snapshot_conversation(import_id uuid,observation_import_id uuid,source_conversation_id text,present boolean);
create table comind.cm_conversation_history_baseline(import_id uuid,source_kind text,certified_at timestamptz);
create table comind_pm.pm_lane_conversation_binding_events(id int,work_item_id int,external_conversation_id text,event_type text,execution_surface text,supersedes_event_id int);
create table comind_pm.pm_work_items(id int,project_id int);
create table comind_pm.pm_projects(id int,canonical_project_id uuid,project_key text);
insert into comind_pm.pm_projects select 1,project_id,project_code from comind.cm_project;
insert into comind_pm.pm_work_items values(1,1);
insert into comind_pm.pm_lane_conversation_binding_events values
 (1,1,'branch','bound','chatgpt',null),(2,1,'retired','bound','chatgpt',null),(3,1,'retired','retired','chatgpt',2);
insert into comind.cm_archive_import(status) values ('PASS');
insert into comind.cm_conversation_history_baseline select import_id,'native_openai_export',now() from comind.cm_archive_import;
insert into comind.cm_archive_snapshot_conversation select import_id,import_id,k,true from comind.cm_archive_import,unnest(array['branch','retired','private']) k;
insert into comind.cm_archive_conversation_observation select import_id,source_conversation_id,'fixture','tree',3,3,now(),
 '{"mapping":{"root":{},"left":{"parent":"root"},"right":{"parent":"root"}}}' from comind.cm_archive_snapshot_conversation;
insert into comind.cm_archive_node_observation select import_id,source_conversation_id,k,now()-interval '5 days'
 from comind.cm_archive_conversation_observation,unnest(array['root','left','right']) k;
insert into comind.cm_conversation(project_id,source) select project_id,'live' from comind.cm_project;
insert into comind.cm_message(conv_id,content,created_at) select conv_id,E'verbatim Ω\n🤯',now()-interval '26 hours' from comind.cm_conversation;
insert into comind.cm_conversation_capture_event(conv_id,sequence_no,captured_at)
 select conv_id,k,now() from comind.cm_conversation,unnest(array[1,3]) k;
insert into comind.cm_conversation(project_id,source) values(gen_random_uuid(),'live');
alter table comind.cm_archive_conversation_observation add column title text;
update comind.cm_archive_conversation_observation set title='CoMind private candidate' where source_conversation_id='private';
alter table comind.cm_archive_node_observation add column role text, add column raw_node jsonb;
