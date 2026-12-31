-- Synthetic issuer #648 fixture. Disposable local PostgreSQL 17 cluster only.
-- Public adapter constants are required by #643 guards. No private assignment IDs.
-- Drop the disposable cluster after testing (roles are cluster-wide).
begin;
set local search_path=pg_catalog;
do $$
begin
 if current_database()<>'issuer648_test'
    or inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1'::inet,'::1'::inet)
    or current_setting('server_version_num')::int / 10000 <> 17
    or exists(select from pg_namespace where nspname not in ('public','pg_catalog','information_schema','pg_toast'))
    or exists(select from pg_class where relnamespace='public'::regnamespace)
    or exists(select from pg_proc where pronamespace='public'::regnamespace)
    or exists(select from pg_type where typnamespace='public'::regnamespace)
 then raise exception 'Requires empty local PostgreSQL 17 issuer648_test';
 end if;
end $$;
create schema agcol004;
create schema comind;
create schema comind_pm;
create role fixture_issuer login;
create role fixture_other login;
create role anon;
create role authenticated;
create role service_role;
create role agcol004_6bd538e50ff84a6ab7d31c4d1472b61b;
create role agcol004_30c14d03745e48c49e77d0cc45ff4795;
grant usage on schema agcol004 to agcol004_6bd538e50ff84a6ab7d31c4d1472b61b,agcol004_30c14d03745e48c49e77d0cc45ff4795;

create table comind_pm.pm_work_items(
 id uuid primary key default gen_random_uuid(), work_key text unique not null,
 metadata jsonb not null default '{}', status text not null default 'ready', project_id uuid, title text);
create table comind_pm.pm_lane_conversation_binding_events(
 id uuid primary key default gen_random_uuid(), work_item_id uuid not null references comind_pm.pm_work_items,
 event_type text not null check(event_type in ('bound','retired')), external_conversation_id text not null,
 supersedes_event_id uuid references comind_pm.pm_lane_conversation_binding_events, metadata jsonb not null default '{}');
-- 20261016_001 PM authorization shape, unrelated project/event FKs omitted.
create table if not exists comind_pm.pm_authorizations (
    id uuid primary key default gen_random_uuid(),
    project_id uuid,
    work_item_id uuid references comind_pm.pm_work_items(id) on delete cascade,
    event_id uuid,
    authorization_type text not null,
    decision text not null,
    scope text not null,
    authorized_by text not null,
    authorized_by_type text not null default 'human',
    source_system text not null default 'chatgpt',
    source_ref text,
    effective_at timestamptz not null default now(),
    expires_at timestamptz,
    conditions jsonb not null default '{}'::jsonb,
    evidence jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now(),
    constraint pm_authorizations_scope_check
        check (project_id is not null or work_item_id is not null or event_id is not null),
    constraint pm_authorizations_type_check
        check (authorization_type = any (array[
            'approval'::text,
            'clearance'::text,
            'delegation'::text,
            'revocation'::text,
            'exception'::text
        ])),
    constraint pm_authorizations_decision_check
        check (decision = any (array[
            'approved'::text,
            'denied'::text,
            'granted'::text,
            'revoked'::text,
            'expired'::text,
            'pending'::text
        ])),
    constraint pm_authorizations_actor_type_check
        check (authorized_by_type = any (array[
            'human'::text,
            'agent'::text,
            'system'::text,
            'connector'::text
        ])),
    constraint pm_authorizations_source_system_check
        check (source_system = any (array[
            'supabase'::text,
            'github'::text,
            'notion'::text,
            'drive'::text,
            'linear'::text,
            'chatgpt'::text,
            'manual'::text
        ]))
);
create table comind.cm_org(org_id uuid primary key);
create table comind.cm_actor(actor_id uuid primary key, org_id uuid references comind.cm_org,
 kind text, handle text, display_name text);
create table comind.cm_agent(agent_id uuid primary key);
create table comind.cm_project(project_id uuid primary key, org_id uuid references comind.cm_org, meta jsonb);
create table comind.cm_task(task_id uuid primary key, project_id uuid references comind.cm_project,
 title text, description text, status text, updated_at timestamptz default now());
create table agcol004.case_binding(project_id uuid primary key references comind.cm_project);
create table agcol004.live_task(tid uuid primary key);
-- Foundry substrate excerpt from 20261008_006.
CREATE OR REPLACE FUNCTION comind.cm_reject_foundry_substrate_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = comind, public, pg_temp
AS $$
BEGIN
    RAISE EXCEPTION 'Foundry substrate provenance is append-only';
END;
$$;

CREATE TABLE IF NOT EXISTS comind.cm_foundry_agent_profile (
    profile_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID NOT NULL UNIQUE
        REFERENCES comind.cm_agent(agent_id) ON DELETE RESTRICT,
    actor_id UUID NOT NULL UNIQUE
        REFERENCES comind.cm_actor(actor_id) ON DELETE RESTRICT,
    org_id UUID NOT NULL
        REFERENCES comind.cm_org(org_id) ON DELETE RESTRICT,
    role_code TEXT NOT NULL,
    display_name TEXT NOT NULL,
    authority_floor TEXT NOT NULL DEFAULT 'C0',
    authority_ceiling TEXT NOT NULL DEFAULT 'C1',
    instruction_version TEXT NOT NULL,
    runtime_defaults JSONB NOT NULL DEFAULT '{}'::jsonb,
    competencies JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    activated_at TIMESTAMPTZ,
    retired_at TIMESTAMPTZ,
    CONSTRAINT cm_foundry_agent_profile_role_code_ck CHECK (
        role_code ~ '^[a-z][a-z0-9_]{1,63}$'
    ),
    CONSTRAINT cm_foundry_agent_profile_authority_floor_ck CHECK (
        authority_floor IN ('C0', 'C1', 'C2', 'C3', 'C4')
    ),
    CONSTRAINT cm_foundry_agent_profile_authority_ceiling_ck CHECK (
        authority_ceiling IN ('C0', 'C1', 'C2', 'C3', 'C4')
    ),
    CONSTRAINT cm_foundry_agent_profile_authority_order_ck CHECK (
        substring(authority_floor from 2)::int <= substring(authority_ceiling from 2)::int
    ),
    CONSTRAINT cm_foundry_agent_profile_instruction_version_ck CHECK (
        instruction_version ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'
    ),
    CONSTRAINT cm_foundry_agent_profile_runtime_defaults_ck CHECK (
        jsonb_typeof(runtime_defaults) = 'object'
    ),
    CONSTRAINT cm_foundry_agent_profile_competencies_ck CHECK (
        jsonb_typeof(competencies) = 'array'
    ),
    CONSTRAINT cm_foundry_agent_profile_status_ck CHECK (
        status IN ('draft', 'active', 'suspended', 'retired')
    )
);

CREATE TABLE IF NOT EXISTS comind.cm_foundry_capability (
    capability_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    capability_code TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    action TEXT NOT NULL,
    target_kind TEXT NOT NULL,
    max_authority TEXT NOT NULL DEFAULT 'C1',
    risk_class TEXT NOT NULL DEFAULT 'low',
    cost_bearing BOOLEAN NOT NULL DEFAULT FALSE,
    adapter TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT cm_foundry_capability_code_ck CHECK (
        capability_code ~ '^[a-z][a-z0-9._:-]{1,127}$'
    ),
    CONSTRAINT cm_foundry_capability_action_ck CHECK (
        action ~ '^[a-z][a-z0-9._:-]{1,127}$'
    ),
    CONSTRAINT cm_foundry_capability_target_kind_ck CHECK (
        target_kind ~ '^[a-z][a-z0-9._:-]{1,127}$'
    ),
    CONSTRAINT cm_foundry_capability_authority_ck CHECK (
        max_authority IN ('C0', 'C1', 'C2', 'C3', 'C4')
    ),
    CONSTRAINT cm_foundry_capability_risk_ck CHECK (
        risk_class IN ('low', 'moderate', 'high', 'critical')
    ),
    CONSTRAINT cm_foundry_capability_adapter_ck CHECK (
        adapter ~ '^[a-z][a-z0-9._:-]{1,127}$'
    )
);

CREATE TABLE IF NOT EXISTS comind.cm_foundry_capability_grant (
    grant_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id UUID NOT NULL
        REFERENCES comind.cm_foundry_agent_profile(profile_id) ON DELETE RESTRICT,
    capability_id UUID NOT NULL
        REFERENCES comind.cm_foundry_capability(capability_id) ON DELETE RESTRICT,
    org_id UUID NOT NULL
        REFERENCES comind.cm_org(org_id) ON DELETE RESTRICT,
    project_id UUID REFERENCES comind.cm_project(project_id) ON DELETE RESTRICT,
    environment TEXT NOT NULL DEFAULT 'isolated',
    authority_ceiling TEXT NOT NULL DEFAULT 'C1',
    scope JSONB NOT NULL DEFAULT '{}'::jsonb,
    granted_by_actor_id UUID NOT NULL
        REFERENCES comind.cm_actor(actor_id) ON DELETE RESTRICT,
    grant_reason TEXT NOT NULL,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    CONSTRAINT cm_foundry_capability_grant_environment_ck CHECK (
        environment IN ('isolated', 'staging', 'production')
    ),
    CONSTRAINT cm_foundry_capability_grant_authority_ck CHECK (
        authority_ceiling IN ('C0', 'C1', 'C2', 'C3', 'C4')
    ),
    CONSTRAINT cm_foundry_capability_grant_scope_ck CHECK (
        jsonb_typeof(scope) = 'object'
    ),
    CONSTRAINT cm_foundry_capability_grant_expiry_ck CHECK (
        expires_at IS NULL OR expires_at > granted_at
    ),
    CONSTRAINT cm_foundry_capability_grant_revocation_ck CHECK (
        revoked_at IS NULL OR revoked_at >= granted_at
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cm_foundry_capability_grant_active_project
    ON comind.cm_foundry_capability_grant (profile_id, capability_id, environment, project_id)
    WHERE revoked_at IS NULL AND project_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_cm_foundry_capability_grant_active_global
    ON comind.cm_foundry_capability_grant (profile_id, capability_id, environment)
    WHERE revoked_at IS NULL AND project_id IS NULL;

CREATE TABLE IF NOT EXISTS comind.cm_foundry_authorization_request (
    authorization_request_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    requesting_profile_id UUID
        REFERENCES comind.cm_foundry_agent_profile(profile_id) ON DELETE RESTRICT,
    requesting_actor_id UUID NOT NULL
        REFERENCES comind.cm_actor(actor_id) ON DELETE RESTRICT,
    capability_id UUID NOT NULL
        REFERENCES comind.cm_foundry_capability(capability_id) ON DELETE RESTRICT,
    project_id UUID REFERENCES comind.cm_project(project_id) ON DELETE RESTRICT,
    task_id UUID REFERENCES comind.cm_task(task_id) ON DELETE RESTRICT,
    authority_level TEXT NOT NULL,
    environment TEXT NOT NULL DEFAULT 'isolated',
    target_kind TEXT NOT NULL,
    target_ref TEXT,
    reason TEXT NOT NULL,
    evidence_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending',
    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    CONSTRAINT cm_foundry_authorization_request_authority_ck CHECK (
        authority_level IN ('C0', 'C1', 'C2', 'C3', 'C4')
    ),
    CONSTRAINT cm_foundry_authorization_request_environment_ck CHECK (
        environment IN ('isolated', 'staging', 'production')
    ),
    CONSTRAINT cm_foundry_authorization_request_target_ck CHECK (
        target_kind ~ '^[a-z][a-z0-9._:-]{1,127}$'
    ),
    CONSTRAINT cm_foundry_authorization_request_evidence_refs_ck CHECK (
        jsonb_typeof(evidence_refs) = 'array'
    ),
    CONSTRAINT cm_foundry_authorization_request_status_ck CHECK (
        status IN ('pending', 'approved', 'denied', 'cancelled', 'expired')
    ),
    CONSTRAINT cm_foundry_authorization_request_expiry_ck CHECK (
        expires_at IS NULL OR expires_at > requested_at
    )
);

CREATE TABLE IF NOT EXISTS comind.cm_foundry_authorization_decision (
    authorization_decision_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    authorization_request_id UUID NOT NULL UNIQUE
        REFERENCES comind.cm_foundry_authorization_request(authorization_request_id) ON DELETE RESTRICT,
    decision TEXT NOT NULL,
    decided_by_actor_id UUID NOT NULL
        REFERENCES comind.cm_actor(actor_id) ON DELETE RESTRICT,
    decision_basis TEXT NOT NULL,
    policy_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    effective_until TIMESTAMPTZ,
    CONSTRAINT cm_foundry_authorization_decision_decision_ck CHECK (
        decision IN ('approved', 'denied', 'cancelled')
    ),
    CONSTRAINT cm_foundry_authorization_decision_policy_refs_ck CHECK (
        jsonb_typeof(policy_refs) = 'array'
    ),
    CONSTRAINT cm_foundry_authorization_decision_effective_until_ck CHECK (
        effective_until IS NULL OR effective_until > decided_at
    )
);

-- Lease tables, immutable event trigger and finish function from 20261009_009.
CREATE TABLE IF NOT EXISTS comind.cm_foundry_work_lease (
 task_id uuid PRIMARY KEY REFERENCES comind.cm_task(task_id) ON DELETE RESTRICT,
 state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready','leased','completed','exhausted')),
 not_before timestamptz NOT NULL DEFAULT now(),
 attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
 max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 100),
 fencing_epoch bigint NOT NULL DEFAULT 0 CHECK (fencing_epoch >= 0),
 worker_instance_id text,
 lease_token uuid,
 lease_expires_at timestamptz,
 first_claimed_at timestamptz,
 last_claimed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((state = 'leased') = (worker_instance_id IS NOT NULL AND lease_token IS NOT NULL AND lease_expires_at IS NOT NULL)),
 CHECK (worker_instance_id IS NULL OR char_length(worker_instance_id) BETWEEN 1 AND 128)
);
CREATE INDEX IF NOT EXISTS idx_cm_foundry_work_dispatch ON comind.cm_foundry_work_lease
 (not_before, task_id) WHERE state IN ('ready','leased');
CREATE TABLE IF NOT EXISTS comind.cm_foundry_work_lease_event (
 event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 task_id uuid NOT NULL REFERENCES comind.cm_foundry_work_lease(task_id) ON DELETE RESTRICT,
 event_type text NOT NULL CHECK (event_type IN ('claimed','reclaimed','released','completed','exhausted')),
 fencing_epoch bigint NOT NULL,
 worker_instance_id text,
 occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cm_foundry_work_lease_event_task ON comind.cm_foundry_work_lease_event(task_id, occurred_at);
DROP TRIGGER IF EXISTS trg_cm_foundry_work_lease_event_immutable
 ON comind.cm_foundry_work_lease_event;
CREATE TRIGGER trg_cm_foundry_work_lease_event_immutable
 BEFORE UPDATE OR DELETE ON comind.cm_foundry_work_lease_event
 FOR EACH ROW EXECUTE FUNCTION comind.cm_reject_foundry_substrate_mutation();
CREATE OR REPLACE FUNCTION comind.cm_foundry_finish_work(p_task uuid,p_worker text,p_token uuid,p_epoch bigint,p_complete boolean DEFAULT true)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE v_count integer; v_state text;
BEGIN
 UPDATE comind.cm_foundry_work_lease l SET
 state=CASE WHEN p_complete THEN 'completed' WHEN l.attempt_count>=l.max_attempts THEN 'exhausted' ELSE 'ready' END,
 worker_instance_id=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
 WHERE l.task_id=p_task AND l.state='leased' AND l.worker_instance_id=p_worker
 AND l.lease_token=p_token AND l.fencing_epoch=p_epoch AND l.lease_expires_at>clock_timestamp()
 RETURNING l.state INTO v_state;
 GET DIAGNOSTICS v_count=ROW_COUNT;
 IF v_count=0 THEN RETURN false; END IF;
 INSERT INTO comind.cm_foundry_work_lease_event(task_id,event_type,fencing_epoch,worker_instance_id)
 VALUES(p_task,CASE WHEN v_state='completed' THEN 'completed' WHEN v_state='exhausted' THEN 'exhausted' ELSE 'released' END,p_epoch,p_worker);
 RETURN true;
END $$;
alter function comind.cm_foundry_finish_work(uuid,text,uuid,bigint,boolean) set search_path=pg_catalog,comind;
create table agcol004.agent_principal(principal name primary key, profile_id uuid unique references comind.cm_foundry_agent_profile, enabled boolean);
insert into comind.cm_org values ('64800000-0000-4000-8000-000000000003');
insert into comind.cm_project select 'b5769bec-ad57-487a-afbc-2c473778c6ba',org_id,'{"environment":"isolated"}' from comind.cm_org;
insert into agcol004.case_binding select project_id from comind.cm_project;
insert into comind.cm_actor(actor_id,org_id,kind,handle)
select id::uuid,org_id,kind,handle from comind.cm_org cross join (values
 ('c4e472cc-fab7-41c9-9a61-7b9ff84d473b','service','comind.development'),
 ('64800000-0000-4000-8000-000000000004','agent','forge'),
 ('64800000-0000-4000-8000-000000000005','agent','proof')) as ids(id,kind,handle);
insert into comind.cm_agent select actor_id from comind.cm_actor where kind='agent';
insert into comind.cm_foundry_agent_profile(profile_id,agent_id,actor_id,org_id,role_code,display_name,instruction_version,runtime_defaults,status)
select (case handle when 'forge' then '6bd538e5-0ff8-4a6a-b7d3-1c4d1472b61b' else '30c14d03-745e-48c4-9e77-d0cc45ff4795' end)::uuid,
 actor_id,actor_id,org_id,'agcol_004_'||handle,upper(handle),'fixture.1','{"paid_provider_allowed":false}','active'
from comind.cm_actor where kind='agent';
insert into agcol004.agent_principal select 'agcol004_'||replace(profile_id::text,'-',''),profile_id,true from comind.cm_foundry_agent_profile;
insert into comind.cm_foundry_capability(capability_id,capability_code,description,action,target_kind,adapter)
values ('64800000-0000-4000-8000-000000000006','agcol004.private.draft','Synthetic isolated private draft','draft','private_output','agcol004');
insert into comind.cm_task(task_id,project_id,title,description,status)
select '64800000-0000-4000-8000-000000000001',project_id,'WF643-REAL-001 / Synthetic #555 checklist','Draft a synthetic private checklist for #555. No provider calls or external actions.','todo' from comind.cm_project;
insert into comind.cm_foundry_authorization_request(authorization_request_id,requesting_profile_id,requesting_actor_id,
 capability_id,project_id,task_id,authority_level,target_kind,target_ref,reason)
select '64800000-0000-4000-8000-000000000002',p.profile_id,p.actor_id,c.capability_id,t.project_id,t.task_id,'C1',c.target_kind,
 encode(sha256(convert_to(jsonb_build_array(t.task_id,t.title,t.description,p.profile_id,p.role_code,p.instruction_version)::text,'UTF8')),'hex'),
 'Synthetic issuer integration test'
from comind.cm_task t cross join comind.cm_foundry_agent_profile p cross join comind.cm_foundry_capability c
where p.role_code='agcol_004_forge';
insert into comind.cm_foundry_work_lease(task_id,not_before,max_attempts) select task_id,'infinity',2 from comind.cm_task;
commit;
