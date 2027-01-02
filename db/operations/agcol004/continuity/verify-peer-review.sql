-- Roll back operator stop, permission interruption and automatic resumption.
begin;
set local lock_timeout='2s';
select pg_advisory_xact_lock(643,1734);
delete from agcol004.peer_observation;
call agcol004.peer_tick();
do $$ begin
 if (select count(distinct requester) from agcol004.peer_observation where successes=1)<>17 then raise exception 'Initial coverage';end if;
end $$;
do $$ declare m record;begin
 for m in select principal from agcol004.duty_matrix loop
  execute format('revoke execute on function agcol004.read_feedback() from %I',m.principal);
 end loop;
end $$;
call agcol004.peer_tick();
do $$ begin
 if (select count(distinct requester) from agcol004.peer_observation where result='blocked_42501' and failures=1 and next_check>clock_timestamp())<>17 then raise exception 'Failed interruption';end if;
end $$;
do $$ declare m record;begin
 for m in select principal from agcol004.duty_matrix loop
  execute format('grant execute on function agcol004.read_feedback() to %I',m.principal);
 end loop;
end $$;
update agcol004.peer_observation set next_check=now()-interval '1 second',checked_at=now()-interval '1 day' where failures=1;
do $$ begin
 for i in 1..6 loop perform pg_sleep(0.01);call agcol004.peer_tick();end loop;
 if (select count(distinct requester) from agcol004.peer_observation where failures=0 and last_success>last_failure)<>17 then raise exception 'Insufficient restored routes';end if;
 if (select count(*) from agcol004.peer_observation where successes>=1)<>(select count(*) from agcol004.review_edges) then raise exception 'Incomplete edge coverage';end if;
end $$;
savepoint disable_one;
update agcol004.agent_principal set enabled=false where profile_id=(select profile_id from agcol004.duty_matrix where display_name='Scout');
do $$ begin
 if exists(select from agcol004.review_edges where requester=(select profile_id from comind.cm_foundry_agent_profile where display_name='Scout' and status='active' limit 1)) then raise exception 'Stop failed';end if;
end $$;
rollback to savepoint disable_one;
select count(*) edges,count(distinct requester) requesters,count(*) filter(where last_success>last_failure) recovered,count(*) filter(where budget_ms<>100) calibrated from agcol004.peer_observation;
rollback;
