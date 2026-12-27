do $$
declare
  primary_login text := 'comind_runbook_scheduler_login';
  recovery_login text := 'comind_runbook_recovery_login';
  console_login text := 'comind_runbook_console_login';
  f text;
  r text;
begin
  if not has_function_privilege(primary_login,'comind_drb_test.scheduler_binding()','EXECUTE')
    or not has_function_privilege(primary_login,'comind_drb_test.record_bound_scheduler_receipt(jsonb,bigint)','EXECUTE')
    or not has_function_privilege(recovery_login,'comind_drb_test.recovery_due_bound()','EXECUTE')
    or not has_function_privilege(recovery_login,'comind_drb_test.recovery_check_bound(text,bigint,timestamptz,text,bigint)','EXECUTE')
    or has_function_privilege(primary_login,'comind_drb_test.record_scheduler_receipt(jsonb)','EXECUTE')
    or has_function_privilege(recovery_login,'comind_drb_test.recovery_check(timestamptz,text,bigint)','EXECUTE')
    or not has_function_privilege(console_login,'comind_drb_test.console_status()','EXECUTE')
  then raise exception 'Fenced entrypoint privilege mismatch'; end if;
  foreach r in array array[primary_login,recovery_login,console_login,'anon','authenticated'] loop
    if has_table_privilege(r,'comind_drb_test.runbook_binding','SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege(r,'comind_pm.pm_events','SELECT,INSERT,UPDATE,DELETE')
      or has_table_privilege(r,'comind_drb_test.recovery_control','SELECT,INSERT,UPDATE,DELETE')
    then raise exception 'Direct binding or evidence permission for %',r; end if;
    foreach f in array array['scheduler_binding()','record_bound_scheduler_receipt(jsonb,bigint)','recovery_due_bound()','recovery_check_bound(text,bigint,timestamptz,text,bigint)'] loop
      if has_function_privilege(r,'comind_drb_test.'||f,'EXECUTE') is distinct from
        ((r=primary_login and (f like 'scheduler_binding%' or f like 'record_bound_scheduler%'))
         or (r=recovery_login and f like 'recovery_%'))
      then raise exception 'Unexpected scoped privilege for %: %',r,f; end if;
    end loop;
  end loop;
end $$;
