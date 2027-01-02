-- Does not access live ballot contents or acquire a lease.
do $test$
begin
  if not exists(select 1 from pg_attribute a join pg_class c on a.attrelid=c.oid
    where c.oid='agcol004.forge_host_admission'::regclass and c.relrowsecurity
    and a.attname='signed_ballot' and a.atttypid='jsonb'::regtype and not a.attisdropped)
    or exists(select 1 from unnest(array['anon','authenticated','service_role']) r
      where has_column_privilege(r,'agcol004.forge_host_admission','signed_ballot','select,insert,update'))
    then raise exception 'Private PROOF envelope isolation failed'; end if;
end $test$;
