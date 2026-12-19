set local lock_timeout='2s';
select pg_advisory_xact_lock(643,1734);
alter table agcol004.peer_observation
 add column if not exists follow_up boolean not null default false,
 add column if not exists rechecks bigint not null default 0,
 add column if not exists normalized bigint not null default 0,
 add column if not exists last_lesson text not null default 'baseline';
create or replace function agcol004.update_review_strategy()
returns trigger language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if old.follow_up then
   new.rechecks:=old.rechecks+1;
   new.follow_up:=false;
   if new.failures=0 and new.elapsed_ms<=old.budget_ms then
     new.normalized:=old.normalized+1;
     new.last_lesson:='within_prior_budget_on_recheck';
   else
     new.last_lesson:='persistent_anomaly_review';
   end if;
 elsif new.failures=0 and old.failures>0 then
   new.follow_up:=true;
   new.last_lesson:='confirm_recovery';
 elsif new.failures=0 and old.successes>=3 and new.elapsed_ms>new.budget_ms then
   new.follow_up:=true;
   new.last_lesson:='confirm_slow_read';
 elsif new.failures>0 then
   new.last_lesson:=case when new.failures>=3 then 'held' else 'bounded_retry' end;
 end if;
 return new;
end $$;
revoke all on function agcol004.update_review_strategy() from public,anon,authenticated,service_role;
create or replace trigger observe_review_change before update of checks
 on agcol004.peer_observation for each row execute function agcol004.update_review_strategy();
create or replace procedure agcol004.peer_tick()
language plpgsql as $tick$
declare
  r record; a record; b record; seen boolean; outcome text; elapsed numeric;
  started timestamptz; prior agcol004.peer_observation; budget numeric; delay integer;
  requester_ok boolean; proof boolean;
begin
  if current_user<>'postgres' or session_user<>'postgres' then raise insufficient_privilege; end if;
  set local search_path=pg_catalog;
  set local lock_timeout='1s';
  if not pg_try_advisory_xact_lock(643,1734) then return; end if;
  -- Choose least recently checked healthy edges. Failed edges back off independently.
  for r in
    select distinct on (e.requester) e.*
    from agcol004.review_edges e left join agcol004.peer_observation o using(requester,responder,source_event)
    where o.next_check is null or (o.next_check<=clock_timestamp() and o.failures<3)
    order by e.requester,
      case when o.checked_at is null or o.checked_at<clock_timestamp()-interval '6 minutes' then 0
           when o.follow_up then 1 else 2 end, o.checked_at nulls first,e.responder,e.source_event
  loop
    select * into prior from agcol004.peer_observation
       where requester=r.requester and responder=r.responder and source_event=r.source_event;
    started:=clock_timestamp();
    budget:=greatest(5,least(500,coalesce(prior.mean_ms*3,100)));
    outcome:='unverified';
    begin
      select * into strict a from agcol004.duty_matrix where profile_id=r.requester;
      select * into strict b from agcol004.duty_matrix where profile_id=r.responder;
      if a.principal::text<>'agcol004_'||replace(a.profile_id::text,'-','') or
         b.principal::text<>'agcol004_'||replace(b.profile_id::text,'-','') or
         a.project_id<>'b5769bec-ad57-487a-afbc-2c473778c6ba' or b.project_id<>a.project_id then
         raise insufficient_privilege;
      end if;
      if exists(select from pg_roles where rolname in (a.principal,b.principal) and (rolsuper or rolcreaterole or rolbypassrls)) then raise insufficient_privilege; end if;
      execute format('set local role %I',a.principal);
      select jsonb_typeof(agcol004.read_feedback())='array' and current_user=a.principal into requester_ok;
      perform count(*) from agcol004.my_private_assignments();
      if r.reverse_check then
        select exists(select from jsonb_array_elements(agcol004.read_inbox()) v
          where v->>'event'=r.source_event::text and v->>'digest'=r.digest
          and encode(sha256(convert_to(v->>'summary','UTF8')),'hex')=r.digest) into seen;
      else
        perform agcol004.read_inbox();
        seen:=true;
      end if;
      reset role;
      if requester_ok is not true or seen is not true then raise exception 'missing requester evidence';end if;
      -- Recipient uses its own permissions. A reverse check validates the sender's
      -- scoped feedback access and the broker reconciles the original source digest.
      execute format('set local role %I',b.principal);
      select current_user=b.principal and jsonb_typeof(agcol004.read_feedback())='array' into proof;
      if not r.reverse_check then
        select exists(select from jsonb_array_elements(agcol004.read_inbox()) v
          where v->>'event'=r.source_event::text and v->>'digest'=r.digest
          and encode(sha256(convert_to(v->>'summary','UTF8')),'hex')=r.digest) into seen;
      end if;
      reset role;
      if proof and seen and exists(select from agcol004.review_edges where requester=r.requester
        and responder=r.responder and source_event=r.source_event and digest=r.digest)
      then outcome:=case when r.reverse_check then 'reverse_reconciled' else 'recipient_verified' end;
      else outcome:='receipt_missing';end if;
    exception when others then
      -- Subtransaction also restores the invoker identity. No error payload is logged.
      outcome:='blocked_'||sqlstate;
    end;
    elapsed:=round(extract(epoch from clock_timestamp()-started)*1000,3);
    proof:=outcome in ('recipient_verified','reverse_reconciled');
    delay:=case when proof then 0 else least(3600,60*(1<<least(coalesce(prior.failures,0),6))) end;
    insert into agcol004.peer_observation as hist(requester,responder,source_event,checked_at,last_success,last_failure,checks,successes,failures,result,elapsed_ms,mean_ms,budget_ms,slow_count,next_check)
      values(r.requester,r.responder,r.source_event,started,
        case when proof then started else prior.last_success end,
        case when proof then prior.last_failure else started end,
        coalesce(prior.checks,0)+1,coalesce(prior.successes,0)+proof::int,
        case when proof then 0 else coalesce(prior.failures,0)+1 end,outcome,elapsed,
        case when proof then round(coalesce(prior.mean_ms,elapsed)*0.8+elapsed*0.2,3) else prior.mean_ms end,
        budget,coalesce(prior.slow_count,0)+(elapsed>budget)::int,
        started+make_interval(secs=>delay))
      on conflict(requester,responder,source_event) do update set
       (checked_at,last_success,last_failure,checks,successes,failures,result,elapsed_ms,mean_ms,budget_ms,slow_count,next_check)=
       (excluded.checked_at,excluded.last_success,excluded.last_failure,excluded.checks,excluded.successes,excluded.failures,excluded.result,excluded.elapsed_ms,excluded.mean_ms,excluded.budget_ms,excluded.slow_count,excluded.next_check);
  end loop;
end $tick$;
revoke all on procedure agcol004.peer_tick() from public,anon,authenticated;

