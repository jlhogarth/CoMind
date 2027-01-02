-- Private contract generation for a single role and a single approved task.
create or replace function agcol004.private_contract(id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $fn$
declare
 agent agcol004.agent_principal:=agcol004.bound_agent();
 op text:='receipt_'||replace(id::text,'-','');
begin
 if not exists(select from agcol004.work_scope s
   where s.task_id=id and s.profile_id=agent.profile_id
   and s.principal=agent.principal and s.title='Continuity / private contract'
   and s.description='Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.') then raise insufficient_privilege; end if;
 return jsonb_build_object('task',id,'role',agent.profile_id,
  'api',jsonb_build_object('openapi','3.1.0','info',jsonb_build_object('title','Private Test receipt','version','1.0.0'),
    'paths',jsonb_build_object('/test/'||id::text,jsonb_build_object('get',jsonb_build_object(
      'operationId',op,'security','[{"taskBearer":[]}]'::jsonb,
      'responses','{"200":{"description":"Scoped Test receipt"},"403":{"description":"Access denied"}}'::jsonb))),
    'components','{"securitySchemes":{"taskBearer":{"type":"http","scheme":"bearer"}}}'::jsonb),
  'tool',jsonb_build_object('name',op,'description','Read the authorized Test operation result',
    'inputSchema','{"type":"object","properties":{},"additionalProperties":false}'::jsonb));
end $fn$;
revoke all on function agcol004.private_contract(uuid) from public,anon,authenticated,service_role;
do $$ declare a record;
begin
 for a in select principal from agcol004.agent_principal where enabled loop
  execute format('grant execute on function agcol004.private_contract(uuid) to %I',a.principal);
 end loop;
end $$;
-- Exact deterministic templates only. Test operator commissions independently.
create or replace procedure agcol004.continuity_tick()
language plpgsql security invoker as $tick$
declare
 x record; claim jsonb; receipt jsonb; report text; contract jsonb;
begin
 set local search_path=pg_catalog;
 set local lock_timeout='2s';
 if not pg_try_advisory_xact_lock(643,1720) then return; end if;
 select s.*,l.state,l.fencing_epoch into x
 from agcol004.work_scope s join comind.cm_foundry_work_lease l using(task_id)
 where l.not_before='infinity' and l.attempt_count<l.max_attempts
 and (l.state='ready' or (l.state='leased' and l.lease_expires_at<=clock_timestamp()))
 and s.deadline>clock_timestamp()+interval '5 seconds'
 and not exists(select from agcol004.private_output o where o.task_id=s.task_id)
 and has_schema_privilege(s.principal,'agcol004','usage')
 and has_function_privilege(s.principal,'agcol004.work_private(uuid,bigint,uuid,text)','execute')
 and has_function_privilege(s.principal,'agcol004.read_inbox()','execute')
 and has_function_privilege(s.principal,'agcol004.read_feedback()','execute')
 and not has_table_privilege(s.principal,'agcol004.private_output','insert')
 and ((s.title in ('WF643-D1 / '||s.display_name,'WF643-D2 / '||s.display_name,'Continuity / role check')
 and s.description='Verify scoped inbox and feedback reads. Produce one deterministic Test capability receipt only. No external effects.')
 or (s.title='Continuity / private contract' and s.description='Create a private OpenAPI and MCP contract for this Test operation. No publication or provider calls.'
 and has_function_privilege(s.principal,'agcol004.private_contract(uuid)','execute'))
 or (s.display_name='VAULT' and s.title='Continuity / lease receipt'
 and s.description='Generate a deterministic private Test lease receipt only. No external effects.'))
 order by s.deadline,s.title,s.task_id limit 1 for update of l skip locked;
 if not found then return; end if;
 execute format('set local role %I',x.principal);
 -- Use the actual access paths before claiming. Never copy inbox contents.
 perform 1 from agcol004.read_inbox() limit 1;
 perform 1 from agcol004.read_feedback() limit 1;
 if x.title='Continuity / private contract' then
  contract:=agcol004.private_contract(x.task_id);
  if contract->>'task' is distinct from x.task_id::text or contract->>'role' is distinct from x.profile_id::text then raise exception 'contract mismatch'; end if;
 end if;
 claim:=agcol004.work_private(x.task_id);
 if claim is null then reset role; return; end if;
 if claim->>'brief' is distinct from x.description or claim->>'role' is distinct from x.display_name then raise exception 'binding changed'; end if;
 report:=format('%s private deterministic Test receipt for %s. Epoch %s, previous epoch %s. Scoped inbox and feedback reads succeeded. Verify output hash and grant closure. No provider execution.',x.display_name,x.task_id,claim->>'epoch',x.fencing_epoch);
 if contract is not null then report:=contract::text; end if;
 receipt:=agcol004.work_private(x.task_id,(claim->>'epoch')::bigint,(claim->>'token')::uuid,report);
 reset role;
 if receipt->>'stored' is distinct from x.task_id::text then raise exception 'storage mismatch'; end if;
end $tick$;
revoke all on procedure agcol004.continuity_tick() from public,anon,authenticated,service_role;
