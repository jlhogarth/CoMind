do $$
begin
  if (select count(*) from pg_class where relnamespace='outcomes_646'::regnamespace and relkind='r' and relrowsecurity)<>3
     or exists(select from pg_roles where rolname='outcomes_646_worker' and (rolcanlogin or rolbypassrls or rolsuper))
     or exists(select from pg_roles where rolname in ('anon','authenticated','service_role') and
       (has_schema_privilege(rolname,'outcomes_646','USAGE') or pg_has_role(rolname,'outcomes_646_worker','MEMBER')))
     or has_table_privilege('outcomes_646_worker','outcomes_646.enrollment','UPDATE,INSERT,DELETE')
     or has_table_privilege('outcomes_646_worker','outcomes_646.evidence','UPDATE,DELETE')
     or not has_table_privilege('outcomes_646_worker','outcomes_646.evidence','INSERT')
     or not has_column_privilege('outcomes_646_worker','outcomes_646.journal','snapshot','UPDATE') then
    raise exception 'Outcomes 646 role isolation failed';
  end if;
end $$;
