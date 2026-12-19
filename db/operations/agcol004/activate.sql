-- Activate only after the exact approved manifest has been independently reconciled.
do $$begin
 if (select count(*) from agcol004.source_routes)<>28 then raise exception 'Unexpected authorized route count';end if;
 if (select count(*) from agcol004.agent_principal where enabled)<>17 then raise exception 'Agent bindings missing';end if;
 if exists(select from agcol004.agent_submission) then raise exception 'Reconcile live follow-up work before re-enrollment';end if;
 insert into agcol004.delivery_scope select * from agcol004.source_routes on conflict do nothing;
 if exists(select * from agcol004.source_routes except select * from agcol004.delivery_scope)
 or exists(select * from agcol004.delivery_scope except select * from agcol004.source_routes) then raise exception 'Scope mismatch';end if;
end $$;
select cron.schedule('agcol004-private-draft-delivery','* * * * *','SET LOCAL ROLE agcol004_delivery; SELECT agcol004.tick()');
