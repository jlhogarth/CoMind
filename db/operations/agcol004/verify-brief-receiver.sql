-- Pre-activation test on the approved BRAND-001 snapshot only. Run after DDL in same rollback transaction.
set local search_path=pg_catalog;
do $$ declare k int; begin
 select count(*) into k from agcol004.agent_principal where enabled and
  pg_has_role('postgres',principal,'SET') and not has_function_privilege(principal,'agcol004.receive_briefs()','EXECUTE')
  and not has_table_privilege(principal,'agcol004.brief_receipt','SELECT');
 if k<>17 then raise exception 'role isolation'; end if;
end $$;
savepoint disabled;
update agcol004.agent_principal set enabled=false where profile_id='97d5d804-e6eb-443c-93f5-727e3994a9c4';
do $$ begin if agcol004.receive_briefs()<>0 then raise exception 'disabled'; end if; end $$;
rollback to disabled;
savepoint revoked;
update comind.cm_foundry_capability_grant set revoked_at=now() where grant_id='ff8fd068-2b1d-493a-a41b-2b8afe8a59fd';
do $$ begin if agcol004.receive_briefs()<>0 then raise exception 'revoked'; end if; end $$;
rollback to revoked;
set local search_path=pg_catalog;
do $$ begin
 if agcol004.receive_briefs()<>1 or agcol004.receive_briefs()<>0 then raise exception 'delivery or replay mismatch'; end if;
end $$;
select b.task_id,b.epoch,l.state,l.attempt_count,t.status,b.brief_sha256=encode(sha256(convert_to(t.description,'UTF8')),'hex') matches from agcol004.brief_receipt b join comind.cm_foundry_work_lease l using(task_id) join comind.cm_task t using(task_id);
rollback;
