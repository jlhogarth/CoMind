-- Run as postgres in CoMind Test. Require unchanged bodies, ACLs and owner.
do $verify$
begin
  if current_database()<>'postgres' or current_user<>'postgres'
    or not exists(select from agcol004.case_binding where project_id='b5769bec-ad57-487a-afbc-2c473778c6ba')
    or (select count(*) from cron.job where active and schedule='* * * * *' and jobname in
       ('agcol004-assignment-intake','agcol004-scoped-read-provisioning','agcol004-brief-receiver','agcol004-peer-review'))<>4
  then raise exception 'Test target or scheduler mismatch'; end if;
  if (select count(*) from (values
    ('peer_tick', '2bab0876f11c65c82522072709a44d3d', false, '{postgres=X/postgres}', 'p', false),
    ('provision_reads', 'e39cf93d27843d0c1951fd9e79d33de5', false, '{postgres=X/postgres}', 'f', true),
    ('receive_briefs', '3091e0c557c605854393eb3689d23852', false, '{postgres=X/postgres}', 'f', false),
    ('route_assignments', 'cd74458d47910ea4c31be85c8fc9af5c', true, '{postgres=X/postgres,agcol004_delivery=X/postgres}', 'f', true)
  ) as expected(fn,body_hash,definer,acl,kind,fixed_path)
  join pg_proc p on p.proname=expected.fn and p.pronamespace='agcol004'::regnamespace
    and p.pronargs=0 and p.prokind::text=expected.kind and p.proowner='postgres'::regrole
    and md5(p.prosrc)=expected.body_hash and p.prosecdef=expected.definer
    and p.proacl::text=expected.acl
    and array_remove(array_remove(coalesce(p.proconfig,'{}'::text[]),'join_collapse_limit=4'),'from_collapse_limit=4')
      =case when fixed_path then array['search_path=pg_catalog'] else '{}'::text[] end
    and p.proconfig @> array['join_collapse_limit=4','from_collapse_limit=4']
  )<>4 then raise exception 'Unexpected AGCOL routine or planner settings'; end if;
end
$verify$;
select jobid,status,count(*) runs,round(avg(extract(epoch from end_time-start_time)*1000)) mean_ms
from (select jobid,status,start_time,end_time from cron.job_run_details order by runid desc limit 500) recent
where jobid in (9,11,14,24) and start_time >=
 (select (to_date(left(version,8),'YYYYMMDD') + substring(version from 9)::time) at time zone 'UTC'
  from supabase_migrations.schema_migrations where name='agcol004_bound_join_planning')
group by jobid,status order by jobid,status;
