-- Shared isolated PG17 dependencies for archive classification and Chat retention.
create schema comind_pm;
create role anon;
create role authenticated;
create role service_role;
create table comind.cm_archive_conversation_observation(import_id uuid,source_conversation_id text,raw_source_hash text,topology_hash text,node_count int,message_count int,updated_at timestamptz,raw_conversation jsonb,primary key(import_id,source_conversation_id));
create table comind.cm_archive_node_observation(import_id uuid,source_conversation_id text,source_message_id text,created_at timestamptz);
create table comind.cm_archive_import(import_id uuid default gen_random_uuid(),status text);
create table comind.cm_archive_snapshot_conversation(import_id uuid,observation_import_id uuid,source_conversation_id text,present boolean);
create table comind.cm_conversation_history_baseline(import_id uuid,source_kind text,certified_at timestamptz);
create table comind_pm.pm_lane_conversation_binding_events(id int,work_item_id int,external_conversation_id text,event_type text,execution_surface text,supersedes_event_id int);
create table comind_pm.pm_work_items(id int,project_id int);
create table comind_pm.pm_projects(id int,canonical_project_id uuid,project_key text);
alter table comind.cm_archive_conversation_observation add column title text;
alter table comind.cm_archive_node_observation add column role text, add column raw_node jsonb;
