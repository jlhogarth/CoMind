-- AGCOL-004 / #643. Exact, private, read-only operator acceptance.
-- psql -X -v ON_ERROR_STOP=1 -v task_id=... -v request_id=... -f verify-native-completion.sql
-- Do not use a broad query or publish its results. No state changes or dispatch.
with input as (
  select :'task_id'::uuid as task_id, :'request_id'::uuid as request_id
), checks as (
  select i.task_id, i.request_id,
    (r.authorization_request_id is not null and t.task_id is not null and
      r.project_id=t.project_id and r.project_id=(select project_id from agcol004.case_binding) and
      r.environment='isolated' and r.authority_level='C1' and r.target_kind='private_output') as exact_request,
    (r.status='approved' and exists (
      select 1 from comind.cm_foundry_authorization_decision d
      join comind.cm_foundry_capability_grant g on g.grant_id=p.grant_id
      join comind.cm_foundry_agent_profile ap on ap.profile_id=p.profile_id
      where d.authorization_request_id=i.request_id and d.decision='approved'
        and d.decided_by_actor_id=g.granted_by_actor_id and d.decided_by_actor_id<>ap.actor_id
        and ap.role_code='agcol_004_forge'
        and d.decided_at<=p.created_at and p.created_at<d.effective_until
        and r.requesting_profile_id=p.profile_id and r.requesting_actor_id=ap.actor_id
        and g.profile_id=p.profile_id and g.capability_id=r.capability_id
        and g.project_id=r.project_id and g.environment='isolated' and g.authority_ceiling='C1'
        and g.scope=jsonb_build_object('task_id',i.task_id,'request_id',i.request_id,'target_ref',p.target)
        and g.granted_at<=p.created_at and p.created_at<g.expires_at
        and p.created_at<r.expires_at and g.revoked_at is not null and g.revoked_at>=p.created_at
      ) and not exists(select 1 from comind.cm_foundry_authorization_decision d
         where d.authorization_request_id=i.request_id and d.decision<>'approved')) as independent_grant,
    (p.task_id is not null and p.request_id=i.request_id and p.target=r.target_ref
      and p.digest=encode(sha256(convert_to(p.body,'UTF8')),'hex') and p.epoch=2) as stored_output,
    (t.status='done' and l.state='completed' and l.fencing_epoch=p.epoch and l.attempt_count=2
      and exists(select 1 from comind.cm_foundry_work_lease_event e where e.task_id=i.task_id
        and e.event_type='claimed' and e.fencing_epoch=1 and e.occurred_at<=p.created_at)
      and exists(select 1 from comind.cm_foundry_work_lease_event e where e.task_id=i.task_id
        and e.event_type='reclaimed' and e.fencing_epoch=2 and e.occurred_at<=p.created_at)) as recovered,
    (a.task_id is not null and to_jsonb(a)->>'request_id'=i.request_id::text
      and jsonb_typeof(to_jsonb(a)->'qualification_envelope')='object'
      and a.signed_ballot is not null and a.target=p.target
      and a.run_id<>a.reviewer_run_id and a.created_at<=p.created_at and p.created_at<a.expires_at
      and (a.revoked_at is null or a.revoked_at>=v.recorded_at)
      and s.author_run=a.run_id and s.epoch=p.epoch and s.output_digest=p.digest) as bound_admission,
    (v.task_id is not null and v.author_run=a.run_id and v.reviewer_run=a.reviewer_run_id
      and v.author_run<>v.reviewer_run and v.profile_id<>p.profile_id and v.digest=p.digest
      and exists(select 1 from comind.cm_foundry_agent_profile rp
        join comind.cm_foundry_agent_profile ap on ap.profile_id=p.profile_id and ap.org_id=rp.org_id
        where rp.profile_id=v.profile_id and rp.role_code='agcol_004_proof')
      and v.recorded_at>=p.created_at and v.recorded_at<a.expires_at and v.verdict='ACCEPT'
      and v.findings->'authority'->>'status'='PASS' and v.findings->'evidence'->>'status'='PASS'
      and v.findings->'action'->>'status'='PASS' and v.findings->'status'->>'status'='PASS') as independent_acceptance,
    r.status as request_status, l.state as lease_state, l.attempt_count,
    a.run_id as author_run, a.reviewer_run_id as reviewer_run, p.digest, v.verdict, v.recorded_at
  from input i
  left join comind.cm_foundry_authorization_request r on r.authorization_request_id=i.request_id and r.task_id=i.task_id
  left join comind.cm_task t on t.task_id=i.task_id
  left join comind.cm_foundry_work_lease l on l.task_id=i.task_id
  left join agcol004.private_output p on p.task_id=i.task_id and p.request_id=i.request_id
  left join agcol004.forge_host_admission a on a.task_id=i.task_id and to_jsonb(a)->>'request_id'=i.request_id::text
  left join agcol004.forge_recovery_input s on s.task_id=i.task_id and s.author_run=a.run_id and s.epoch=p.epoch
  left join agcol004.forge_review_receipt v on v.task_id=i.task_id and v.author_run=a.run_id and v.reviewer_run=a.reviewer_run_id
)
select *, case
  when exact_request is not true then 'WRONG_OR_UNKNOWN_REQUEST'
  when independent_grant is not true then 'AUTHORITY_OR_OUTPUT_NOT_VERIFIED'
  when stored_output is not true then 'OUTPUT_NOT_VERIFIED'
  when recovered is not true then 'RECOVERY_NOT_VERIFIED'
  when bound_admission is not true then 'ADMISSION_NOT_VERIFIED'
  when independent_acceptance is not true then 'REVIEW_NOT_VERIFIED'
  else 'NATIVE_RECEIPT_CHAIN_MATCHED'
end as disposition
from checks;
