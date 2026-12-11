-- Canonical Test only. Stop with select cron.unschedule('cfr-638-test-intake').
do $$
declare cmd constant text:='set statement_timeout=''20s''; select comind.cm_cfr_sweep_live();';
begin
 if current_user<>'postgres' or not exists(select from cron.job where jobname='cfr-638-test-project-review' and active and username=current_user)
 or to_regprocedure('comind.cm_cfr_sweep_live()') is null then raise exception 'Test owner prerequisites missing'; end if;
 if exists(select from cron.job where jobname='cfr-638-test-intake') then
   if not exists(select from cron.job where jobname='cfr-638-test-intake' and command=cmd and schedule='*/2 * * * *' and active and username=current_user)
   then raise exception 'Schedule conflict or paused'; end if;
 else perform cron.schedule('cfr-638-test-intake','*/2 * * * *',cmd); end if;
end $$;
