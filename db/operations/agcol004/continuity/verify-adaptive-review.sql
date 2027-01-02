begin;
set local lock_timeout='2s';
select pg_advisory_xact_lock(643,1734);
update agcol004.peer_observation set checked_at=now()-interval '3 minutes',next_check=now()-interval '1 second',follow_up=false,successes=greatest(successes,3);
create temporary table probe on commit drop as select distinct on (requester) requester,responder,source_event,rechecks from agcol004.peer_observation order by requester,checked_at,responder;
update agcol004.peer_observation o set checked_at=now(),checks=checks+1,elapsed_ms=501,budget_ms=500
 from probe p where (o.requester,o.responder,o.source_event)=(p.requester,p.responder,p.source_event);
do $$ begin
 if (select count(*) from agcol004.peer_observation where follow_up)<>17 then raise exception 'Did not learn';end if;
end $$;
call agcol004.peer_tick();
do $$ begin
 if (select count(*) from agcol004.peer_observation o join probe p using(requester,responder,source_event) where not o.follow_up and o.rechecks=p.rechecks+1 and o.failures=0)<>17 then raise exception 'Missed follow-up';end if;
end $$;
select o.last_lesson,count(*) roles from agcol004.peer_observation o join probe p using(requester,responder,source_event) group by 1;
rollback;
