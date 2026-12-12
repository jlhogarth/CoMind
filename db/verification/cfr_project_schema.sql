-- Synthetic isolated empty PostgreSQL 17 only. Never run on a hosted schema.
create schema comind;
create table comind.cm_project(project_id uuid primary key,project_code text);
insert into comind.cm_project values('8ac9fab3-35df-48fb-b1df-95285fee9dc0','COMIND');
create table comind.cm_retention_policy(rp_id uuid primary key default gen_random_uuid(), name text unique, description text,rules jsonb);
create table comind.cm_conversation(conv_id uuid primary key default gen_random_uuid(),project_id uuid,source text);
create table comind.cm_message(msg_id uuid primary key default gen_random_uuid(),conv_id uuid,content text, created_at timestamptz);
create table comind.cm_message_attachment(attach_id uuid,msg_id uuid);
create table comind.cm_conversation_capture_event(capture_event_id uuid primary key default gen_random_uuid(),conv_id uuid,sequence_no bigint,captured_at timestamptz);
create table comind.cm_assistant_generation(conv_id uuid,status text);
create table comind.cm_conversation_recovery_checkpoint(checkpoint_id uuid primary key,conv_id uuid);
