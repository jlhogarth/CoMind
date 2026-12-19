-- #643 Test broker. Invoker only. No grants or job scheduling in worker.
create procedure agcol004.continuity_tick()
language plpgsql security invoker as $tick$
declare
 v constant uuid := '0d1abbdf-1ff7-4bca-bbe4-174f44dd5d4a';
 r constant uuid := '33816eaa-2a78-4fb0-a581-4bb98b43b3e9';
 p constant uuid := '2f8322a8-bd71-41bd-b72e-fff31037d591';
 x record; claim jsonb; receipt jsonb; report text; validated int;
begin
 set local search_path=pg_catalog;
 set local lock_timeout='2s';
 if not pg_try_advisory_xact_lock(643,1720) then return; end if;
 select s.*,l.state,l.fencing_epoch into x
 from agcol004.work_scope s join comind.cm_foundry_work_lease l using(task_id)
 where l.not_before='infinity' and l.attempt_count<l.max_attempts
 and (l.state='ready' or (l.state='leased' and l.lease_expires_at<=clock_timestamp()))
 and not exists(select from agcol004.private_output o where o.task_id=s.task_id)
 and (
 (s.task_id=v and s.display_name='VAULT' and s.description='Generate a deterministic recovery receipt from this Test lease. Permit one claim interruption and one lost acknowledgement. No external effects.')
 or (s.task_id=r and s.display_name='RADAR' and s.description='Report whether the paired VAULT lease is interrupted while this independent Test task progresses. No external effects.')
 or (s.task_id=p and s.display_name='PROOF' and s.description='Independently recompute both Test digests and check event chronology, closed grants and completed epochs. No launch authorization.'
 and (select count(*) from agcol004.private_output where task_id in (v,r))=2)
 or (s.display_name='VAULT' and s.title='Continuity / lease receipt'
 and s.description='Generate a deterministic private Test lease receipt only. No external effects.'))
 order by case s.task_id when v then 1 when r then 2 when p then 3 else 4 end,s.deadline,s.task_id
 limit 1 for update of l skip locked;
 if not found then return; end if;
 if x.task_id=p then
  select count(*) into validated from agcol004.private_output o
  join comind.cm_foundry_work_lease l using(task_id)
  join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id
  join comind.cm_task t on t.task_id=o.task_id
  where o.task_id in (v,r) and t.status='done' and l.state='completed'
  and g.revoked_at is not null and g.profile_id=o.profile_id
  and g.scope->>'task_id'=o.task_id::text and g.scope->>'target_ref'=o.target
  and o.digest=encode(sha256(convert_to(o.body,'UTF8')),'hex')
  and o.epoch=l.fencing_epoch and l.attempt_count=o.epoch
  and o.epoch=case when o.task_id=v then 2 else 1 end
  and (select string_agg(event_type,',' order by occurred_at) from comind.cm_foundry_work_lease_event e
       where e.task_id=o.task_id)=case when o.task_id=v then 'claimed,reclaimed,completed' else 'claimed,completed' end;
  report:=format('PROOF deterministic Test review of %s and %s. %s/2 digest, grant, lease and event checks passed. %s. Independent content review still required.',v,r,validated,
   case when validated=2 and exists(select from agcol004.private_output a join comind.cm_foundry_work_lease b on b.task_id=v where a.task_id=r and a.created_at between b.first_claimed_at and b.last_claimed_at) then 'Continuity checks passed' else 'HOLD for reconciliation' end);
 elsif x.task_id=r then
  report:=format('RADAR Test observation for %s. Paired lease state %s. Independent task can advance. Hold kickoff until recovery and review.',v,(select state from comind.cm_foundry_work_lease where task_id=v));
 end if;
 execute format('set local role %I',x.principal);
 claim:=agcol004.work_private(x.task_id);
 reset role;
 if claim is null then return; end if;
 if claim->>'brief' is distinct from x.description or claim->>'role' is distinct from x.display_name then raise exception 'binding changed'; end if;
 if x.task_id=v and claim->>'epoch'='1' then
  update comind.cm_foundry_work_lease set lease_expires_at=least(lease_expires_at,clock_timestamp()+interval '24 seconds') where task_id=v;
  commit;
  raise exception 'WF643-C intentional interruption after durable claim';
 end if;
 if report is null then
  report:=format('VAULT private Test lease receipt for %s. Claimed epoch %s, previous epoch %s. Verify the final digest and grant closure before retry.',x.task_id,claim->>'epoch',x.fencing_epoch);
 end if;
 execute format('set local role %I',x.principal);
 receipt:=agcol004.work_private(x.task_id,(claim->>'epoch')::bigint,(claim->>'token')::uuid,report);
 reset role;
 if receipt->>'stored' is distinct from x.task_id::text then raise exception 'storage mismatch'; end if;
 if x.task_id=v then
  commit;
  raise exception 'WF643-C intentional interruption after durable output before scheduler acknowledgement';
 end if;
end $tick$;
revoke all on procedure agcol004.continuity_tick() from public,anon,authenticated,service_role;
