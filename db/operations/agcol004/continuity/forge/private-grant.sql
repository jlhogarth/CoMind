-- #643 private issuer. Requires the approved #648 clearance projection.
-- No role enrollment, authentication or PM edits are performed here.
begin;
set local search_path=pg_catalog;
do $$
begin
 if to_regclass('foundry648.current_private_admission') is null or
    exists(select from agcol004.forge_host_admission where revoked_at is null and expires_at>clock_timestamp())
 then raise exception 'idle reviewed #648 control plane required'; end if;
end $$;
create or replace function foundry648.issue_private(clearance uuid, qualification jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog as $fn$
declare
 x record; req comind.cm_foundry_authorization_request; g uuid; d uuid;
 author_run bigint; review_run bigint; cutoff timestamptz; instant timestamptz;
begin
 -- SET ROLE by an administrator is not an independent authenticated login.
 if not exists(select from pg_roles where rolname=session_user and rolcanlogin and not
   (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls))
   or session_user=current_user or session_user in ('anon','authenticated','service_role','authenticator')
   or exists(select from agcol004.agent_principal where principal=session_user)
   or exists(select from pg_auth_members where member=session_user::regrole)
   or exists(select from pg_auth_members where roleid=session_user::regrole and (member<>'postgres'::regrole or set_option or inherit_option or not admin_option))
   or has_table_privilege(session_user,'comind_pm.pm_authorizations','insert,update,delete')
   or has_table_privilege(session_user,'agcol004.forge_review_receipt','insert,update')
   or has_table_privilege(session_user,'agcol004.private_output','insert,update')
   or has_table_privilege(session_user,'comind_pm.pm_work_items','update')
   or has_table_privilege(session_user,'comind_pm.pm_lane_conversation_binding_events','insert,update')
   or has_table_privilege(session_user,'comind.cm_foundry_authorization_decision','insert,update')
   or has_table_privilege(session_user,'comind.cm_foundry_authorization_request','insert,update')
   or has_table_privilege(session_user,'agcol004.forge_host_admission','insert,update')
   or has_table_privilege(session_user,'comind.cm_foundry_capability_grant','insert,update')
   then raise exception 'independent service login required'; end if;
 if current_setting('transaction_isolation')<>'read committed' then
   raise exception 'fresh read committed checks required'; end if;
 perform pg_advisory_xact_lock(hashtext('agcol004.forge_host_admission'));
 select * into strict x from foundry648.private_clearance where clearance_id=clearance and issuer_login=session_user;
 perform 1 from comind_pm.pm_work_items where id=x.work_id for update;
 select * into strict req from comind.cm_foundry_authorization_request where authorization_request_id=x.rid for update;
 select * into strict x from foundry648.private_clearance where clearance_id=clearance and issuer_login=session_user;
 author_run:=(x.packet->>'author_run')::bigint;
 review_run:=(x.packet->>'review_run')::bigint;
 if (author_run>0 and review_run>0 and author_run<>review_run and
     jsonb_typeof(qualification)='object' and qualification - 'message' - 'signature'='{}'::jsonb
     and octet_length(qualification::text)<=16000
     and octet_length(decode(qualification->>'signature','base64'))=64
     and encode(sha256(decode(qualification->>'message','base64')),'hex')=x.packet->>'qualification_sha256'
     and convert_from(decode(qualification->>'message','base64'),'UTF8')::jsonb->>'task'=x.task_id::text
     and encode(sha256(decode(qualification->>'signature','base64')),'hex')=x.packet->>'signature_sha256'
     ) is not true then raise exception 'unbound qualification or runs'; end if;
 -- A committed but unacknowledged call returns the same active grant only.
 if req.status='approved' then
   select s.gid into strict g from agcol004.work_scope s join agcol004.forge_host_admission h on h.request_id=s.rid
     join comind.cm_foundry_authorization_decision a on a.authorization_request_id=s.rid
     where s.rid=x.rid and h.task_id=x.task_id and h.run_id=author_run and h.reviewer_run_id=review_run
       and h.revision=x.packet->>'revision' and h.qualification_envelope=qualification
       and h.revoked_at is null and h.expires_at>clock_timestamp() and h.expires_at<=x.deadline
       and a.policy_refs @> jsonb_build_array(clearance);
   return g;
 end if;
 if req.status<>'pending' or req.expires_at is not null
   or exists(select from comind.cm_foundry_capability_grant where profile_id=x.profile_id and project_id=x.project_id
     and ((revoked_at is null and (expires_at is null or expires_at>clock_timestamp())) or scope->>'task_id'=x.task_id::text))
   or exists(select from agcol004.private_output where task_id=x.task_id)
   or exists(select from agcol004.forge_recovery_input where task_id=x.task_id)
   or exists(select from comind.cm_foundry_work_lease_event where task_id=x.task_id)
   or not exists(select from comind.cm_foundry_work_lease where task_id=x.task_id
      and state='ready' and max_attempts=2 and attempt_count=0 and fencing_epoch=0 and not_before='infinity' for update)
   or exists(select from agcol004.forge_host_admission where task_id=x.task_id or (revoked_at is null and expires_at>clock_timestamp()))
   then raise exception 'reconcile existing work first'; end if;
 instant:=clock_timestamp();
 cutoff:=least(x.deadline,instant+interval '30 minutes');
 if cutoff<=instant+interval '10 minutes' then raise exception 'insufficient recovery window'; end if;
 update comind.cm_foundry_authorization_request set status='approved',expires_at=x.deadline where authorization_request_id=x.rid;
 insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,decided_at,effective_until)
 values(x.rid,'approved',x.issuer_actor,'Independent isolated private draft clearance',jsonb_build_array(x.approval_id,clearance,x.target_ref),instant,x.deadline)
 returning authorization_decision_id into d;
 insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,granted_at,expires_at)
 values(x.profile_id,x.capability_id,x.org_id,x.project_id,'isolated','C1',
 jsonb_build_object('task_id',x.task_id,'request_id',x.rid,'target_ref',x.target_ref),x.issuer_actor,
 'One private #555 checklist, local only, no external spend',instant,cutoff) returning grant_id into g;
 insert into agcol004.forge_host_admission(run_id,revision,task_id,target,qualified_review_run,reviewer_run_id,created_at,expires_at,request_id,qualification_envelope)
 values(author_run,x.packet->>'revision',x.task_id,x.target_ref,review_run,review_run,instant,cutoff,x.rid,qualification);
 if not exists(select from agcol004.work_scope where gid=g and rid=x.rid and deadline>=cutoff)
 then raise exception 'exact scope missing'; end if;
 return g;
end $fn$;
revoke all on function foundry648.issue_private(uuid,jsonb) from public,anon,authenticated,service_role;
-- Separate signer inbox. Only the independently enrolled signer can inspect the
-- exact closed draft and deposit its envelope. An envelope is not a verdict.
-- Both the pinned broker and the independent hosted reviewer verify it again.
create or replace function foundry648.proof_exchange(clearance uuid, ballot jsonb default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $fn$
declare x record; packet jsonb;
begin
 if not exists(select from pg_roles where rolname=session_user and rolcanlogin and not
     (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls))
   or current_user=session_user or session_user in ('anon','authenticated','service_role','authenticator')
   or exists(select from agcol004.agent_principal where principal=session_user)
   or exists(select from pg_auth_members where member=session_user::regrole or (roleid=session_user::regrole and (member<>'postgres'::regrole or set_option or inherit_option or not admin_option)))
   or has_table_privilege(session_user,'comind_pm.pm_authorizations','insert,update,delete')
   or has_table_privilege(session_user,'agcol004.private_output','insert,update')
   or has_table_privilege(session_user,'agcol004.forge_review_receipt','insert,update')
   or has_table_privilege(session_user,'agcol004.forge_host_admission','insert,update')
   or has_function_privilege(session_user,'foundry648.issue_private(uuid,jsonb)','execute')
   then raise exception 'independent signer login required'; end if;
 perform 1 from comind_pm.pm_work_items w join foundry648.private_clearance c on w.id=c.work_id
 where c.clearance_id=clearance and c.packet->>'signer_login'=session_user for share of w;
 if not found then raise exception 'not cleared'; end if;
 select h.task_id,h.run_id,h.reviewer_run_id,h.revision,h.qualification_envelope,
   h.signed_ballot,s.brief,s.evidence,p.body,p.digest into strict x
 from foundry648.private_clearance c join foundry648.current_private_admission v on v.request_id=c.rid
 join agcol004.forge_host_admission h on h.run_id=v.run_id
 join agcol004.private_output p on p.task_id=h.task_id and p.request_id=h.request_id
 join agcol004.forge_recovery_input s on s.task_id=h.task_id and s.author_run=h.run_id
   and s.epoch=p.epoch and s.output_digest=p.digest
 join comind.cm_foundry_work_lease l on l.task_id=p.task_id
 where c.clearance_id=clearance and c.packet->>'signer_login'=session_user and c.issuer_login<>session_user
   and l.state='completed' and l.fencing_epoch=2 and p.epoch=2 and p.profile_id=c.profile_id
   and p.digest=encode(sha256(convert_to(p.body,'UTF8')),'hex')
 for update of h;
 if ballot is null then
   return jsonb_build_object('task',x.task_id,'author',x.run_id::text,'reviewer',x.reviewer_run_id::text,
     'revision',x.revision,'qualification',x.qualification_envelope,'brief',x.brief,'evidence',x.evidence,
     'body',x.body,'digest',x.digest,'ballot',x.signed_ballot);
 end if;
 packet:=convert_from(decode(ballot->>'message','base64'),'UTF8')::jsonb;
 if (ballot - 'signature' - 'message'='{}'::jsonb and octet_length(ballot::text)<=16000
   and octet_length(decode(ballot->>'signature','base64'))=64
   and packet @> jsonb_build_object('task',x.task_id,'author',x.run_id::text,'reviewer',x.reviewer_run_id::text,
     'revision',x.revision,'digest',x.digest,'qualification',encode(sha256(decode(x.qualification_envelope->>'message','base64')),'hex'))
   and packet ?& array['first','final','source']) is not true then raise exception 'ballot scope mismatch'; end if;
 if x.signed_ballot is null then
   update agcol004.forge_host_admission set signed_ballot=ballot where run_id=x.run_id and signed_ballot is null;
   if not found then raise exception 'reconcile ballot'; end if;
 elsif x.signed_ballot<>ballot then raise exception 'ballot conflict'; end if;
 return jsonb_build_object('staged',true,'digest',x.digest);
end $fn$;
revoke all on function foundry648.proof_exchange(uuid,jsonb) from public,anon,authenticated,service_role;
commit;
