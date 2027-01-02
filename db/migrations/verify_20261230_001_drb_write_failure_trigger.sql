do $$
begin
  if (select count(*) from information_schema.columns
      where table_schema='comind_drb_write_test' and table_name='operations'
      and column_name in ('first_conflict','last_observation','conflict_history') and data_type='jsonb') <> 3 then
    raise exception 'RunBook conflict evidence columns are missing';
  end if;
  if exists (
    select 1 from pg_roles
    where rolname in ('anon', 'authenticated', 'comind_runbook_scheduler_login', 'comind_runbook_console_login', 'service_role')
      and (has_schema_privilege(oid, 'comind_drb_write_test', 'USAGE')
        or has_table_privilege(oid, 'comind_drb_write_test.operations', 'SELECT,INSERT,UPDATE,DELETE')
        or has_any_column_privilege(oid, 'comind_drb_write_test.operations', 'SELECT,INSERT,UPDATE')
        or has_function_privilege(oid, 'comind_drb_write_test.lock_ready_volume(text)', 'EXECUTE'))
  ) then
    raise exception 'RunBook write journal grants are too broad';
  end if;
  if not has_schema_privilege('comind_runbook_write_test', 'comind_drb_write_test', 'USAGE')
    or not has_table_privilege('comind_runbook_write_test', 'comind_drb_write_test.operations', 'SELECT')
    or not has_table_privilege('comind_runbook_write_test', 'comind_drb_write_test.operations', 'INSERT')
    or not has_table_privilege('comind_runbook_write_test', 'comind_drb_write_test.operations', 'UPDATE')
    or not has_table_privilege('comind_runbook_write_test', 'comind_drb_write_test.operations', 'DELETE')
    or not has_function_privilege('comind_runbook_write_test', 'comind_drb_write_test.lock_ready_volume(text)', 'EXECUTE')
    or has_table_privilege('comind_runbook_write_test', 'comind_drb_test.runbook_binding', 'SELECT,INSERT,UPDATE,DELETE')
    or exists (
      select 1 from pg_roles where rolname = 'comind_runbook_write_test'
        and (rolsuper or rolinherit or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)
    ) then
    raise exception 'RunBook write journal role is not scoped as expected';
  end if;
end
$$;
