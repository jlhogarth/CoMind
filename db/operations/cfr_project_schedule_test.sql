-- Test only. Reuse the existing pg_cron extension. Refuse a name collision.
begin;
do $schedule$
declare
 n constant text := 'cfr-638-test-project-review';
 cmd constant text := 'select comind.cm_cfr_review_project();';
begin
 perform pg_advisory_xact_lock(638,48);
 if exists(select from cron.job where jobname=n and
    (command<>cmd or username<>current_user or database<>current_database())) then
   raise exception 'Unexpected job owner or command';
 end if;
 if not exists(select from comind.cm_cfr_project_review where reviewed_at>now()-interval '1 day'
   and report->>'archive_mismatches'='0') then raise exception 'Run Test verification first'; end if;
 perform cron.schedule(n,'17 5 * * *',cmd);
end $schedule$;
commit;
