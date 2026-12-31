-- #652 / #486. Test only. One atomic statement, no cron writes.
-- pg_cron serializes run creation in its launcher. Keep an extra 64 IDs
-- of overlap. Never use the search boundary as evidence of completion.
do $patch$
declare src text;
begin
 perform set_config('lock_timeout','2s',true);
 if current_database()<>'postgres' or not exists(
   select from cron.job where jobname='ops-652-watch' and username=current_user)
   or not pg_try_advisory_xact_lock(hashtext('ops_guard.652'))
 then raise exception 'Unexpected target or inspector busy'; end if;
 select prosrc into strict src from pg_proc where oid='ops_guard.inspect()'::regprocedure
   and not prosecdef and proowner=current_user::regrole;
 if position('h.empty_through' in src)>0 then return; end if;
 -- Installed and staged versions differ in containment rules. Preserve each.
 if md5(src) not in ('cbb7674c83785cd13274f5c0cb8c060b','e9c367dadd4dfaab31188cabc1f2c60f')
 then raise exception 'Unknown inspector definition'; end if;
 alter table ops_guard.health add column if not exists empty_through bigint;
 src:=replace(src,'runid>h.cursor_id and runid<=hi',
   'runid>greatest(h.cursor_id,h.empty_through) and runid<=hi');
 -- FOR sets FOUND on exit. Even a single unfinished row prevents advancement.
 src:=replace(src,'  end loop;',E'  end loop;\n  if not found then h.empty_through:=hi-64; end if;');
 src:=replace(src,'set label=j.jobname,cursor_id=', 'set empty_through=h.empty_through,label=j.jobname,cursor_id=');
 execute format('create or replace function ops_guard.inspect() returns void language plpgsql
  security invoker set search_path=pg_catalog set plan_cache_mode=force_custom_plan as %L',src);
end
$patch$;
