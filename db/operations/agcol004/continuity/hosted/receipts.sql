-- AGCOL-004 Test only. Admission and receipt projection are distinct from authoring grants.
create table agcol004.hosted_probe(
 run_id bigint primary key, attempt integer not null check(attempt>0),
 merge_sha text not null check(merge_sha ~ '^[a-f0-9]{40}$'),
 manifest text not null check(manifest ~ '^[a-f0-9]{64}$'),
 issued timestamptz not null default now(), expires timestamptz not null,
 check(expires>issued and expires<=issued+interval '20 minutes'),
 revoked timestamptz
);
revoke all on agcol004.hosted_probe from public,anon,authenticated,service_role;

create view agcol004.hosted_receipts as
select o.task_id,o.digest
 from agcol004.private_output o
 join comind.cm_task t using(task_id)
 join comind.cm_foundry_work_lease l using(task_id)
 join comind.cm_foundry_capability_grant g on g.grant_id=o.grant_id
 join agcol004.duty_matrix d on d.profile_id=o.profile_id and d.project_id=t.project_id
where t.title='Continuity / private contract' and t.status='done'
 and g.environment='isolated' and g.profile_id=o.profile_id and g.revoked_at is not null
 and g.scope->>'task_id'=o.task_id::text and g.scope->>'target_ref'=o.target
 and g.scope->>'request_id'=o.request_id::text
 and l.state='completed' and l.fencing_epoch=o.epoch
 and o.digest=encode(sha256(convert_to(o.body,'UTF8')),'hex')
 and case when o.body is json object then
   o.body::jsonb->>'task'=o.task_id::text and o.body::jsonb->>'role'=o.profile_id::text
   and o.body::jsonb#>>'{tool,name}'='receipt_'||replace(o.task_id::text,'-','')
   and o.body::jsonb#>>array['api','paths','/test/'||o.task_id::text,'get','operationId']='receipt_'||replace(o.task_id::text,'-','')
 else false end;
revoke all on agcol004.hosted_receipts from public,anon,authenticated,service_role;

create function public.wf643_receipts(rid bigint,attempt_no integer,revision text)
returns jsonb language sql security definer set search_path=pg_catalog as $$
 select jsonb_agg(jsonb_build_object('task',r.task_id,'digest',r.digest) order by r.task_id)
 from agcol004.hosted_receipts r
 having count(distinct r.task_id)=17 and count(*)=17 and
 encode(sha256(convert_to(string_agg(r.task_id::text||'/'||r.digest,',' order by r.task_id),'UTF8')),'hex')=
 (select manifest from agcol004.hosted_probe where run_id=rid and attempt=attempt_no and merge_sha=revision
 and revoked is null and clock_timestamp() between issued and expires)
$$;
revoke all on function public.wf643_receipts(bigint,integer,text) from public,anon,authenticated;
grant execute on function public.wf643_receipts(bigint,integer,text) to service_role;
notify pgrst,'reload schema';
