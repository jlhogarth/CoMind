-- Test only. Exercise an actual lower-privilege write and reconcile as owner.
begin;
set local statement_timeout='30s';
select comind.cm_cfr_sweep_live();
select set_config('cfr.fixture_id',gen_random_uuid()::text,true);
insert into comind.cm_conversation(conv_id,project_id,org_id,title,source)
 select current_setting('cfr.fixture_id')::uuid,project_id,org_id,'CFR rollback','live'
 from comind.cm_project where project_id='8ac9fab3-35df-48fb-b1df-95285fee9dc0';
set local role service_role;
select comind.cm_capture_user_message(current_setting('cfr.fixture_id')::uuid,E'  exact Ω\n🧭  ','comind_server','rollback-fixture','{}','{}');
reset role;
do $$
declare cid uuid:=current_setting('cfr.fixture_id')::uuid;
begin
 if exists(select from unnest(array['anon','authenticated','service_role']) r
   where has_function_privilege(r,'comind.cm_cfr_sweep_live()','EXECUTE')
      or has_function_privilege(r,'comind.cm_cfr_classify_archive()','EXECUTE'))
 then raise exception 'Privilege exposure'; end if;
 if exists(select from comind.cm_cfr_project_hold where conv_id=cid) then raise exception 'Unexpected early hold'; end if;
 if comind.cm_cfr_sweep_live()<>3 then raise exception 'Missing app capture'; end if;
 if comind.cm_cfr_sweep_live()<>0 or not exists(select from comind.cm_cfr_project_hold h
   join comind.cm_conversation_capture_event e using(conv_id)
   where h.conv_id=cid and h.kind='message' and h.version_record->>'content'=e.content_delta and e.content_delta=E'  exact Ω\n🧭  ')
 then raise exception 'Content or replay failure'; end if;
end $$;
select 'PASS' as exact_service_role_recovery;
rollback;
