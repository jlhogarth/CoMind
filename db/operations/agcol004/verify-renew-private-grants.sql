-- Run after provision-reads.sql inside the same rollback transaction.
-- Isolated rollback fixture: no historical task or grant is reissued.
do $verify$
declare a record; id uuid; rid uuid; gid uuid; cap uuid; target text; issuer uuid;
 horizon timestamptz:=clock_timestamp()+interval '30 minutes';
 prior timestamptz; new_expiry timestamptz; policy jsonb; first_claim jsonb; second_claim jsonb;
 mode text; sample text:='Rollback-only renewable grant test: one draft after recovery, without publication or external authority.';
begin
 select p.*,b.project_id,ap.principal into strict a
 from agcol004.agent_principal ap join comind.cm_foundry_agent_profile p using(profile_id)
 cross join agcol004.case_binding b join comind.cm_project j using(project_id)
 where ap.enabled and p.status='active' and p.role_code='agcol_004_forge' and j.meta->>'environment'='isolated';
 select actor_id into strict issuer from comind.cm_actor where org_id=a.org_id and kind='service' and handle='comind.development';
 select capability_id into strict cap from comind.cm_foundry_capability where capability_code='agcol004.private.draft' and not cost_bearing;
 if has_function_privilege(a.principal,'agcol004.renew_private_grants()','execute')
  or has_function_privilege('agcol004_delivery','agcol004.renew_private_grants()','execute') then raise exception 'issuer permission leaked'; end if;
 foreach mode in array array['missing','paid','wrong_target','wrong_profile','mixed_authority','expired_decision','cap','valid'] loop
 begin
 horizon:=case mode when 'cap' then clock_timestamp()+interval '4 minutes' when 'expired_decision' then clock_timestamp()-interval '1 second' else clock_timestamp()+interval '30 minutes' end;
 insert into comind.cm_task(project_id,title,description,status) values(a.project_id,'AGCOL-004 renewal rollback test',sample,'todo')
 returning task_id,encode(sha256(convert_to(jsonb_build_array(task_id,title,description,a.profile_id,a.role_code,a.instruction_version)::text,'UTF8')),'hex') into id,target;
 insert into comind.cm_foundry_work_lease(task_id,not_before,max_attempts) values(id,'infinity',3);
 insert into comind.cm_foundry_authorization_request(requesting_profile_id,requesting_actor_id,capability_id,project_id,task_id,authority_level,environment,target_kind,target_ref,reason,evidence_refs,status,expires_at,requested_at)
 values(a.profile_id,a.actor_id,cap,a.project_id,id,'C1','isolated','private_output',target,'Rollback fixture',jsonb_build_array(target),'approved',horizon,clock_timestamp()-interval '2 minutes') returning authorization_request_id into rid;
 policy:=jsonb_build_array('AGCOL-004',target,jsonb_build_object('renewal','agcol004.private.draft/v1','budget_usd',0,
  'request_id',rid,'project_id',a.project_id,'profile_id',a.profile_id,'capability_id',cap,'task_id',id,
  'target_ref',target,'environment','isolated','authority','C1'));
 insert into comind.cm_foundry_authorization_decision(authorization_request_id,decision,decided_by_actor_id,decision_basis,policy_refs,effective_until,decided_at)
 values(rid,'approved',issuer,'Rollback fixture independent issuer',case mode when 'missing' then '[]'::jsonb when 'paid' then jsonb_set(policy,'{2,budget_usd}','1') when 'wrong_target' then jsonb_set(policy,'{2,target_ref}',to_jsonb('wrong'::text)) when 'wrong_profile' then jsonb_set(policy,'{2,profile_id}',to_jsonb(gen_random_uuid())) when 'mixed_authority' then policy || '["Production"]'::jsonb else policy end,horizon,clock_timestamp()-interval '1 minute');
 prior:=clock_timestamp()+interval '3 minutes';
 insert into comind.cm_foundry_capability_grant(profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_by_actor_id,grant_reason,expires_at)
 values(a.profile_id,cap,a.org_id,a.project_id,'isolated','C1',jsonb_build_object('task_id',id,'target_ref',target,'request_id',rid),issuer,'Rollback only',prior) returning grant_id into gid;
 if mode not in ('valid','cap') then
   if agcol004.renew_private_grants()<>0 then raise exception 'policy/budget bypass';end if;
   raise sqlstate 'Z0123';
 end if;
 begin
  update comind.cm_foundry_authorization_request set status='cancelled' where authorization_request_id=rid;
  if agcol004.renew_private_grants()<>0 then raise exception 'cancelled decision renewed';end if;
  raise sqlstate 'Z0124';
 exception when sqlstate 'Z0124' then null;end;
 update comind.cm_task set description=sample||' changed' where task_id=id;
 if agcol004.renew_private_grants()<>0 then raise exception 'changed revision bypass'; end if;
 update comind.cm_task set description=sample where task_id=id;
 begin
  update comind.cm_foundry_capability_grant set revoked_at=clock_timestamp() where grant_id=gid;
  if agcol004.renew_private_grants()<>0 then raise exception 'revocation resurrected'; end if;
  raise sqlstate 'Z0124';
 exception when sqlstate 'Z0124' then null;end;
 begin
  update comind.cm_foundry_capability_grant set granted_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 second' where grant_id=gid;
  if agcol004.renew_private_grants()<>0 then raise exception 'expired grant resurrected'; end if;
  raise sqlstate 'Z0124';
 exception when sqlstate 'Z0124' then null;end;
 -- Exercise normal scheduler entry, not merely the helper.
 perform agcol004.provision_reads();
 select expires_at into strict new_expiry from comind.cm_foundry_capability_grant where grant_id=gid;
 if new_expiry<=prior or new_expiry>horizon then raise exception 'renewal failed';end if;
 if mode='cap' and new_expiry<>horizon then raise exception 'hard expiry not enforced';end if;
 if agcol004.renew_private_grants()<>0 then raise exception 'early duplicate renewal';end if;
 if (select count(*) from comind.cm_audit_log where target_id=gid and action='agcol004.private_grant.renewed')<>1 then raise exception 'audit receipt count';end if;
 execute format('set local role %I',a.principal);
 first_claim:=agcol004.work_private(id);
 reset role;
 if first_claim is null or first_claim->>'epoch'<>'1' then raise exception 'claim failed';end if;
 update comind.cm_foundry_work_lease set lease_expires_at=clock_timestamp()-interval '1 second' where task_id=id;
 execute format('set local role %I',a.principal);
 second_claim:=agcol004.work_private(id);
 if second_claim is null or second_claim->>'epoch'<>'2' then raise exception 'recovery failed';end if;
 begin perform agcol004.work_private(id,1,(first_claim->>'token')::uuid,sample);raise exception 'stale write accepted'; exception when insufficient_privilege then null;end;
 perform agcol004.work_private(id,2,(second_claim->>'token')::uuid,sample);
 begin perform agcol004.work_private(id,2,(second_claim->>'token')::uuid,sample);raise exception 'duplicate write accepted'; exception when insufficient_privilege then null;end;
 reset role;
 if (select count(*) from agcol004.private_output where task_id=id and epoch=2)<>1 or agcol004.renew_private_grants()<>0
 then raise exception 'completion or terminal renewal';end if;
 raise sqlstate 'Z0123';
 exception when sqlstate 'Z0123' then null;
 end;
 end loop;
end $verify$;
select 'PASS renewable draft, audit, negative gates, fenced recovery and one private output (rollback fixture)' as proof;
rollback;
