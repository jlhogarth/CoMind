-- #643 / #648 Test only. Apply after independent review and exact-head qualification.
-- Keep the old row for evidence, never make it eligible for fresh dispatch.
begin;
lock table agcol004.forge_host_admission in access exclusive mode;
do $$
begin
  if exists (select 1 from agcol004.forge_host_admission
             where revoked_at is null and expires_at > clock_timestamp()) then
    raise exception 'active admission: do not migrate';
  end if;
end $$;
alter table agcol004.forge_host_admission
  add column request_id uuid references comind.cm_foundry_authorization_request(authorization_request_id),
  add column qualification_envelope jsonb,
  drop constraint forge_host_admission_task_id_check,
  drop constraint forge_host_admission_target_check,
  add constraint forge_host_admission_exact_binding check (
    (task_id='54002b34-4f56-44e4-aa7e-d78b4bb485aa'::uuid
      and target='4f4ba268bf2c11fc044e5daa089e21eaf2932bf9a50fe56505099732e4b427bc'
      and request_id is null and qualification_envelope is null)
    or (task_id<>'54002b34-4f56-44e4-aa7e-d78b4bb485aa'::uuid
      and target ~ '^[0-9a-f]{64}$' and request_id is not null
      and reviewer_run_id is not null and qualification_envelope is not null
      and jsonb_typeof(qualification_envelope)='object'
      and qualification_envelope ?& array['message','signature']
      and octet_length(qualification_envelope::text)<=16000)
  );
create unique index forge_host_admission_one_fresh_task
  on agcol004.forge_host_admission(task_id) where request_id is not null;

create function agcol004.guard_fresh_forge_admission() returns trigger
language plpgsql set search_path=pg_catalog,agcol004,comind as $$
begin
  if tg_op='UPDATE' then
    if new.run_id is distinct from old.run_id or new.revision is distinct from old.revision
      or new.task_id is distinct from old.task_id or new.target is distinct from old.target
      or new.request_id is distinct from old.request_id
      or new.qualified_review_run is distinct from old.qualified_review_run
      or new.reviewer_run_id is distinct from old.reviewer_run_id
      or new.qualification_envelope is distinct from old.qualification_envelope
      or new.created_at is distinct from old.created_at or new.expires_at is distinct from old.expires_at
      or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at)
      or (old.signed_ballot is not null and new.signed_ballot is distinct from old.signed_ballot)
      or (old.request_id is null and new is distinct from old)
      or (new.signed_ballot is distinct from old.signed_ballot
        and (new.revoked_at is not null or new.expires_at<=clock_timestamp())) then
      raise exception 'admission binding is immutable';
    end if;
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('agcol004.forge_host_admission'));
  if new.request_id is null or new.revoked_at is not null or new.signed_ballot is not null
    or new.expires_at<=clock_timestamp() or new.created_at>clock_timestamp()
    or exists(select 1 from agcol004.forge_host_admission a
      where a.run_id in (new.run_id,new.reviewer_run_id)
        or a.reviewer_run_id in (new.run_id,new.reviewer_run_id))
    or not exists (
      select 1 from agcol004.work_scope s
      join comind.cm_foundry_work_lease l on l.task_id=s.task_id
      where s.task_id=new.task_id and s.target=new.target and s.rid=new.request_id
        and s.principal='agcol004_6bd538e50ff84a6ab7d31c4d1472b61b'
        and s.deadline>clock_timestamp()
        and l.state='ready' and l.fencing_epoch=0 and l.attempt_count=0
        and l.not_before='infinity' -- Isolated work_private lease only; never general queue
    ) then
    raise exception 'fresh independent scope and unused run pair required';
  end if;
  return new;
end $$;
create trigger guard_fresh_forge_admission
  before insert or update on agcol004.forge_host_admission
  for each row execute function agcol004.guard_fresh_forge_admission();
revoke all on function agcol004.guard_fresh_forge_admission() from public,anon,authenticated,service_role;
revoke all on agcol004.forge_host_admission from public,anon,authenticated,service_role;
commit;
