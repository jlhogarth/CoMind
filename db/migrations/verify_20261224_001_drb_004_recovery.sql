do $$
begin
  if not has_function_privilege('comind_runbook_recovery_login','comind_drb_test.recovery_due()','EXECUTE')
    or not has_function_privilege('comind_runbook_recovery_login','comind_drb_test.recovery_check(timestamptz,text,bigint)','EXECUTE')
    or has_function_privilege('comind_runbook_recovery_login','comind_drb_test.record_scheduler_receipt(jsonb)','EXECUTE')
    or has_function_privilege('comind_runbook_recovery_login','comind_drb_test.console_status()','EXECUTE')
    or has_function_privilege('comind_runbook_scheduler_login','comind_drb_test.recovery_check(timestamptz,text,bigint)','EXECUTE')
    or has_function_privilege('anon','comind_drb_test.recovery_check(timestamptz,text,bigint)','EXECUTE')
    or has_function_privilege('authenticated','comind_drb_test.recovery_due()','EXECUTE')
    or has_table_privilege('comind_runbook_recovery_login','comind_pm.pm_events','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('comind_runbook_recovery_login','comind_drb_test.recovery_control','SELECT,INSERT,UPDATE,DELETE')
    or exists (select from pg_roles r where r.rolname = 'comind_runbook_recovery_login'
               and (r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolreplication or r.rolbypassrls or r.rolinherit
               or exists (select from pg_auth_members m where m.member = r.oid)))
  then raise exception 'DRB-004 recovery permission boundary failed'; end if;
end
$$;
