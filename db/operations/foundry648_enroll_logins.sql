-- Existing Test project only. No credentials, memberships, object permissions,
-- PM writes or authority. A separate custodian must bind short-lived access.
begin;
set local search_path=pg_catalog;
do $roles$
declare n name; r record;
 cutoff constant timestamptz:='2027-01-01 02:50:00+00';
 marker constant text:='WF643-REAL-001 private Test identity reservation 20261231';
begin
 perform pg_advisory_xact_lock(hashtext(marker));
 if current_setting('server_version_num')::int/10000<>17
   or clock_timestamp()>=cutoff or clock_timestamp()<cutoff-interval '24 hours'
   or not exists(select from comind.cm_project where project_id='b5769bec-ad57-487a-afbc-2c473778c6ba' and meta->>'environment'='isolated')
   or 1<>(select count(*) from comind.cm_task t join comind.cm_foundry_authorization_request a using(task_id,project_id)
     where t.project_id='b5769bec-ad57-487a-afbc-2c473778c6ba' and t.title like 'WF643-REAL-001%'
       and t.status='todo' and a.status='pending' and a.environment='isolated' and a.authority_level='C1'
       and a.target_kind='private_output' and a.requesting_profile_id='6bd538e5-0ff8-4a6a-b7d3-1c4d1472b61b'
       and a.target_ref=encode(sha256(convert_to(jsonb_build_array(t.task_id,t.title,t.description,a.requesting_profile_id,
            'agcol_004_forge',(select instruction_version from comind.cm_foundry_agent_profile where profile_id=a.requesting_profile_id))::text,'UTF8')),'hex'))
 then raise exception 'outside reserved Test scope'; end if;
 foreach n in array array['cm_wf643_issuer','cm_wf643_proof_signer'] loop
   if not exists(select from pg_roles where rolname=n) then
     execute format('create role %I login noinherit connection limit 1 password null valid until %L',n,cutoff);
     execute format('comment on role %I is %L',n,marker);
     execute format('alter role %I set statement_timeout=%L',n,'12s');
     execute format('alter role %I set idle_in_transaction_session_timeout=%L',n,'15s');
     execute format('alter role %I set search_path=pg_catalog',n);
   end if;
   select * into strict r from pg_roles where rolname=n;
   if shobj_description(r.oid,'pg_authid') is distinct from marker
     or not r.rolcanlogin or r.rolinherit or r.rolconnlimit<>1 or r.rolvaliduntil is distinct from cutoff
     or not coalesce(r.rolconfig @> array['statement_timeout=12s','idle_in_transaction_session_timeout=15s','search_path=pg_catalog'],false)
     or r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication
     or exists(select from pg_auth_members where member=r.oid or (roleid=r.oid and
       (member<>'postgres'::regrole or inherit_option or set_option or not admin_option)))
     or not has_database_privilege(r.oid,current_database(),'connect')
     or has_table_privilege(r.oid,'comind_pm.pm_authorizations','select,insert,update,delete')
     or has_table_privilege(r.oid,'comind.cm_foundry_capability_grant','select,insert,update,delete')
     or has_table_privilege(r.oid,'agcol004.forge_host_admission','select,insert,update,delete')
     or has_table_privilege(r.oid,'agcol004.private_output','select,insert,update,delete')
   then raise exception 'role collision or excess privilege'; end if;
 end loop;
end $roles$;
commit;
