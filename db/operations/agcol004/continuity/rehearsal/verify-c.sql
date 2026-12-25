-- Read-only acceptance, scoped to this commissioned example.
with checks as (
select t.task_id,p.display_name,t.status,l.state,l.attempt_count,o.epoch,
 g.revoked_at is not null and g.grant_id=o.grant_id and g.profile_id=p.profile_id
 and g.scope->>'task_id'=t.task_id::text and o.target=g.scope->>'target_ref'
 and o.request_id::text=g.scope->>'request_id' as closed,
 encode(sha256(convert_to(o.body,'UTF8')),'hex')=o.digest as hash_ok,
 o.created_at,l.first_claimed_at,l.last_claimed_at,
 (select string_agg(e.event_type||'/'||e.fencing_epoch,',' order by e.occurred_at) from comind.cm_foundry_work_lease_event e where e.task_id=t.task_id) as history
from comind.cm_task t join comind.cm_foundry_work_lease l using(task_id)
join agcol004.private_output o using(task_id)
join comind.cm_foundry_agent_profile p on p.profile_id=o.profile_id
join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id
where t.task_id in ('0d1abbdf-1ff7-4bca-bbe4-174f44dd5d4a','33816eaa-2a78-4fb0-a581-4bb98b43b3e9','2f8322a8-bd71-41bd-b72e-fff31037d591')
 and l.fencing_epoch=o.epoch and l.lease_token is null and l.lease_expires_at is null
)
select count(*)=3 and count(distinct task_id)=3 and count(distinct display_name)=3
 and bool_and(coalesce(closed and hash_ok and status='done' and state='completed' and attempt_count=epoch
 and history=case when task_id='0d1abbdf-1ff7-4bca-bbe4-174f44dd5d4a' then 'claimed/1,reclaimed/2,completed/2' else 'claimed/1,completed/1' end,false))
 and (select created_at from checks where task_id='33816eaa-2a78-4fb0-a581-4bb98b43b3e9') between
 (select first_claimed_at from checks where task_id='0d1abbdf-1ff7-4bca-bbe4-174f44dd5d4a') and
 (select last_claimed_at from checks where task_id='0d1abbdf-1ff7-4bca-bbe4-174f44dd5d4a')
 and (select created_at from checks where task_id='2f8322a8-bd71-41bd-b72e-fff31037d591')>(select created_at from checks where task_id='0d1abbdf-1ff7-4bca-bbe4-174f44dd5d4a')
 as passed,jsonb_agg(checks) as receipts from checks;
