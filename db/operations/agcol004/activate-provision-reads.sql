-- Test installer only. Keep role grants separate from dispatcher.
do $activate$
begin
 if not exists (select from agcol004.case_binding b join comind.cm_project p using(project_id)
   where p.slug='agcol-004' and p.meta->>'environment'='isolated')
   or exists(select from cron.job where jobname='agcol004-scoped-read-provisioning')
 then raise exception 'Check Test binding and existing schedule'; end if;
 perform cron.schedule('agcol004-scoped-read-provisioning','* * * * *','SELECT agcol004.provision_reads()');
end $activate$;
