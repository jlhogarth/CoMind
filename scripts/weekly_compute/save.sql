begin;
do $$
begin
  if has_table_privilege('anon','comind.cm_journal_entry','select')
     or has_table_privilege('authenticated','comind.cm_journal_entry','select')
     or not (select relrowsecurity from pg_class where oid='comind.cm_journal_entry'::regclass)
  then raise exception 'Private storage check failed'; end if;
end $$;
insert into comind.cm_journal_entry (journal_id, project_id, title, body, tags)
select :'key'::uuid, project_id, 'Weekly compute to ' || :'cutoff' || ' UTC (exclusive)',
       convert_from(decode(:'report','base64'),'UTF8'), array['finops-weekly', :'cutoff']
from comind.cm_project where project_code='COMIND'
on conflict (journal_id) do nothing;
commit;
