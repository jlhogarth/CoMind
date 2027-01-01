-- Run read-only on canonical Test after a scheduled watchdog tick.
-- Roll back with DROP TRIGGER detect_stalled_cursor ON ops_guard.pulse and
-- DROP FUNCTION ops_guard.detect_stalled_cursor() in one transaction.
-- Keep existing cursor_stalled event evidence when rolling back.
select t.tgenabled in ('O', 'A') as enabled,
  not f.prosecdef as security_invoker,
  not has_function_privilege('anon', f.oid, 'EXECUTE')
    and not has_function_privilege('authenticated', f.oid, 'EXECUTE')
    and not has_function_privilege('service_role', f.oid, 'EXECUTE') as restricted,
  md5(f.prosrc) as detector_fingerprint,
  p.checked as last_pulse,
  extract(epoch from clock_timestamp() - p.checked) as pulse_age_seconds
from pg_trigger t
join pg_proc f on f.oid = t.tgfoid
cross join ops_guard.pulse p
where t.tgrelid = 'ops_guard.pulse'::regclass and t.tgname = 'detect_stalled_cursor'
  and f.oid = 'ops_guard.detect_stalled_cursor()'::regprocedure;

select e.job, e.run, e.recorded, h.cursor_id, coalesce(j.active, false) as active,
  coalesce(j.active and h.cursor_id < e.run and h.paused_at is null, false) as still_blocking
from ops_guard.events e
left join ops_guard.health h on h.job = e.job
left join cron.job j on j.jobid = e.job
where e.kind = 'cursor_stalled' and e.recorded >= now() - interval '24 hours'
order by e.recorded desc, e.job, e.run;
