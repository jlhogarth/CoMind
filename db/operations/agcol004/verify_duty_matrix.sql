-- Run on isolated Test with the 17 initial duty assignments queued.
begin;
do $$
declare m record; other_id uuid; claim jsonb; listed uuid; n int:=0;
begin
 for m in select s.principal,s.task_id from agcol004.work_scope s where s.title like 'WF643 / Duty review / %' order by s.principal loop
 select s.task_id into strict other_id from agcol004.duty_matrix v join comind.cm_task s on s.project_id=v.project_id and s.title='WF643 / Duty review / '||v.display_name where v.principal<>m.principal order by (exists(select from agcol004.work_scope w where w.task_id=s.task_id)) desc limit 1;
 execute format('set local role %I',m.principal);
 select task_id into strict listed from agcol004.my_private_assignments() where title like 'WF643 / Duty review / %';
 if listed<>m.task_id then raise exception 'wrong route'; end if;
 begin perform agcol004.work_private(other_id); raise exception 'Cross-role pickup succeeded'; exception when insufficient_privilege then null; end;
 claim:=agcol004.work_private(listed);
 if claim->>'token' is null then raise exception 'claim failed'; end if;
 perform agcol004.work_private(listed,(claim->>'epoch')::bigint,(claim->>'token')::uuid,'Rollback-only acceptance probe for scoped pickup, private submission, digest readback, and automatic grant closure.');
 reset role;
 if not exists(select from agcol004.private_output o join comind.cm_foundry_work_lease l using(task_id) join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id where o.task_id=listed and l.state='completed' and g.revoked_at is not null and o.digest=encode(sha256(convert_to(o.body,'UTF8')),'hex')) then raise exception 'Missing receipt'; end if;
 n:=n+1;
 end loop;
 if n<>17 then raise exception 'Wrong coverage: %',n; end if;
end $$;
rollback;
