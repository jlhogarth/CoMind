-- After installation, in one transaction. All test mutations touch temporary tables.
begin;
create temp table inputs as select * from agcol004.verified_release_inputs;
do $$begin
 if (select count(*) from inputs)<>3 then raise exception 'Expected current three historical receipts'; end if;
end$$;
create temp table requests as select * from comind.cm_foundry_authorization_request with no data;
create temp table grants as select * from comind.cm_foundry_capability_grant with no data;
create temp table decisions as select * from comind.cm_foundry_authorization_decision with no data;
create temp table contracts as select * from agcol004.release_contract with no data;

-- Exercise the installed eligibility predicate on isolated copies of its sources.
do $$declare def text:=pg_get_viewdef('agcol004.authorized_release'::regclass,true); begin
 def:=replace(def,'agcol004.release_contract','pg_temp.contracts');
 def:=replace(def,'comind.cm_foundry_authorization_request','pg_temp.requests');
 def:=replace(def,'comind.cm_foundry_capability_grant','pg_temp.grants');
 def:=replace(def,'comind.cm_foundry_authorization_decision','pg_temp.decisions');
 execute 'create temp view eligible_test as '||def;
end$$;
insert into contracts values(gen_random_uuid(),'synthetic-target',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'synthetic-pair','synthetic-verdict',repeat('1',64));
insert into requests(authorization_request_id,task_id,project_id,requesting_profile_id,requesting_actor_id,capability_id,requested_at,expires_at,environment,authority_level,status,target_kind,target_ref)
select gen_random_uuid(),downstream,project_id,profile_id,gen_random_uuid(),(select capability_id from comind.cm_foundry_capability where capability_code='agcol004.private.draft'),now()-interval '1 minute',now()+interval '1 hour','isolated','C1','approved','private_handoff',contract_digest from contracts;
insert into grants(grant_id,profile_id,capability_id,org_id,project_id,environment,authority_ceiling,scope,granted_at,expires_at)
select gen_random_uuid(),c.profile_id,r.capability_id,c.org_id,c.project_id,'isolated','C1',jsonb_build_object('request_id',r.authorization_request_id,'task_id',c.downstream,'target_ref',c.contract_digest),r.requested_at,r.expires_at from contracts c,requests r;
insert into decisions(authorization_decision_id,authorization_request_id,decision,decided_by_actor_id,decided_at)
select gen_random_uuid(),authorization_request_id,'approved',gen_random_uuid(),requested_at from requests;
do $$declare fault text;begin
 if (select count(*) from eligible_test)<>1 then raise exception 'valid contract denied';end if;
 foreach fault in array array[
 'update contracts set downstream=gen_random_uuid()', 'update contracts set contract_digest=repeat(''2'',64)',
 'update requests set requesting_profile_id=gen_random_uuid()', 'update requests set environment=''production''',
 'update requests set target_kind=''private_output''','update requests set status=''cancelled''',
 'update grants set scope=scope-''request_id''','update grants set revoked_at=now()',
 'update grants set expires_at=now()','update decisions set decision=''denied''',
 'update decisions set decided_by_actor_id=(select requesting_actor_id from requests)',
 'update requests set capability_id=gen_random_uuid()', 'delete from decisions'
 ] loop
 begin
 execute fault;
 if exists(select from eligible_test) then raise exception 'Unexpected release for %',fault; end if;
 raise exception using errcode='Z0001',message='restore fixture';
 exception when sqlstate 'Z0001' then null;
 end;
 end loop;
end$$;
-- Recheck stored receipts through the installed recovery query after each fault.
create temp table leases as select l.* from comind.cm_foundry_work_lease l join inputs i on l.task_id=i.tid;
create temp table outputs as select o.* from agcol004.private_output o join inputs i on o.task_id=i.tid;
do $$declare def text:=pg_get_viewdef('agcol004.verified_release_inputs'::regclass,true);fault text;begin
 execute 'create temp view recovered as '||replace(replace(def,'comind.cm_foundry_work_lease','pg_temp.leases'),'agcol004.private_output','pg_temp.outputs');
 if (select count(*) from recovered)<>3 then raise exception 'receipt fixture mismatch';end if;
 foreach fault in array array['update leases set state=''leased''','update leases set fencing_epoch=fencing_epoch+1',
 'update leases set lease_token=gen_random_uuid()','update outputs set body=body||''changed''',
 'update outputs set request_id=gen_random_uuid()','update outputs set grant_id=gen_random_uuid()'] loop
 begin
 execute fault;
 if exists(select from recovered) then raise exception 'Invalid recovery accepted for %',fault;end if;
 raise exception using errcode='Z0001',message='restore fixture';
 exception when sqlstate 'Z0001' then null;
 end;
 end loop;
end$$;
select 'Matched scoped release, 13 authority denials, 3 historical receipts, 6 recovery denials' as verified;
rollback;
