-- Test only. Refuse to replace an existing or paused job.
begin;
do $activate$
declare cmd text:='SET LOCAL ROLE agcol004_delivery; SELECT agcol004.route_assignments();';
begin
 perform pg_advisory_xact_lock(hashtext('agcol004.assignment.install'));
 if not exists(select 1 from cron.job where jobname='agcol004-assignment-intake') then
  perform cron.schedule('agcol004-assignment-intake','* * * * *',cmd);
 elsif not exists(select 1 from cron.job where jobname='agcol004-assignment-intake' and command=cmd and schedule='* * * * *' and active) then
  raise exception 'Review existing job or stop before activation';
 end if;
end $activate$;
commit;
