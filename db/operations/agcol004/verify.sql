-- Rollback-only Test verification. Run as the authorized Test installer.
begin;
do $$ declare
 sender name; reader name; operator_id uuid; parent uuid; output uuid; branch uuid; operation uuid:=gen_random_uuid();
begin
 select principal into strict sender from agcol004.agent_principal a join comind.cm_foundry_agent_profile p using(profile_id) where p.display_name='ATLAS';
 select principal into strict reader from agcol004.agent_principal a join comind.cm_foundry_agent_profile p using(profile_id) where p.display_name='FORGE';
 select user_id into strict operator_id from comind.cm_agent_operations_operator;
 execute format('set local role %I',sender);
 parent:=(agcol004.read_inbox()->0->>'event')::uuid;
 output:=agcol004.submit(operation,parent,'objection','Rollback-only Test. Request an independent consumption receipt.');
 if agcol004.submit(operation,parent,'objection','Rollback-only Test. Request an independent consumption receipt.')<>output then raise exception 'Duplicate submission';end if;
 begin perform agcol004.submit(gen_random_uuid(),gen_random_uuid(),'proposal','Wrong scope');raise exception 'Scope escaped';
 exception when insufficient_privilege then null;end;
 set local role agcol004_delivery;
 begin
  if agcol004.tick()<>4 then raise exception 'Unexpected initial route count';end if;
  raise sqlstate 'P6430' using message='Simulated interruption before commit';
 exception when sqlstate 'P6430' then null; end;
 if agcol004.tick()<>4 or agcol004.tick()<>0 then raise exception 'Recovery or replay failed';end if;
 execute format('set local role %I',reader);
 if not exists(select from jsonb_array_elements(agcol004.read_inbox()) x where x->>'event'=output::text) then raise exception 'Missing recipient receipt';end if;
 reset role;
 perform set_config('request.jwt.claim.sub',operator_id::text,true);
 set local role authenticated;
 branch:=public.agcol004_intervene(output,null,gen_random_uuid(),'prompt','Rollback-only Test. Show source evidence.');
 perform public.agcol004_intervene(output,branch,gen_random_uuid(),'deny','Rollback-only Test. Hold this evidence.');
 execute format('set local role %I',reader);
 if exists(select from jsonb_array_elements(agcol004.read_inbox()) x where x->>'event'=output::text) then raise exception 'Denied artifact visible';end if;
 if not exists(select from jsonb_array_elements(agcol004.read_feedback()) x where x->>'branch'=branch::text) then raise exception 'Missing branch feedback';end if;
end $$;
rollback;
