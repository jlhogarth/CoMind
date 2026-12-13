-- Run in a rollback transaction after installing the adapter and staging the initial package.
do $test$
declare a record; c jsonb; old jsonb; n int:=0; wrong uuid; sample text:='Rollback-only transaction verifying fenced writes, isolation and replay after interrupted execution.';
begin
 for a in select * from agcol004.work_scope where title like 'WF643-A / %' loop
  select task_id into strict wrong from comind.cm_task where title like 'WF643-A / %' and task_id<>a.task_id limit 1;
  execute format('set local role %I',a.principal);
  begin perform agcol004.work_private(wrong); raise exception 'wrong role accepted'; exception when insufficient_privilege then null; end;
  c:=agcol004.work_private(a.task_id);
  if c is null or agcol004.work_private(a.task_id) is not null then raise exception 'collision'; end if;
  reset role;
  update comind.cm_foundry_work_lease set lease_expires_at=now()-interval '1 minute' where task_id=a.task_id;
  execute format('set local role %I',a.principal);
  old:=c; c:=agcol004.work_private(a.task_id);
  begin perform agcol004.work_private(a.task_id,(old->>'epoch')::bigint,(old->>'token')::uuid,sample); raise exception 'stale accepted'; exception when insufficient_privilege then null; end;
  reset role;
  begin
   update comind.cm_task set description=description||' changed' where task_id=a.task_id;
   execute format('set local role %I',a.principal);
   perform agcol004.work_private(a.task_id,2,(c->>'token')::uuid,sample); raise exception 'edit accepted';
  exception when insufficient_privilege then null; end;
  begin
   update comind.cm_foundry_capability_grant set revoked_at=clock_timestamp() where grant_id=a.gid;
   execute format('set local role %I',a.principal);
   perform agcol004.work_private(a.task_id,2,(c->>'token')::uuid,sample); raise exception 'revoked accepted';
  exception when insufficient_privilege then null; end;
  execute format('set local role %I',a.principal);
  perform agcol004.work_private(a.task_id,2,(c->>'token')::uuid,sample);
  begin perform agcol004.work_private(a.task_id,2,(c->>'token')::uuid,sample); raise exception 'duplicate accepted'; exception when insufficient_privilege then null; end;
  reset role; n:=n+1;
 end loop;
 if n<>17 then raise exception 'expected 17'; end if;
end $test$;
select count(*) as outputs,count(distinct profile_id) as roles from agcol004.private_output where epoch=2;
rollback;
