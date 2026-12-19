-- AGCOL-004 isolated Test. Discovery only. Derive ordering from the commissioned graph.
create or replace function agcol004.peer_provisioning()
returns table(role_name text, expected_artifact text, prerequisite_roles jsonb, wave integer)
language sql stable security definer set search_path=pg_catalog as $$
 with recursive roster as materialized (
   select m.display_name::text as name,m.artifact,m.predecessors
   from agcol004.duty_matrix m
   where exists (select 1 from agcol004.duty_matrix caller
     where caller.project_id=m.project_id and caller.principal=coalesce(nullif(current_setting('role'),'none'),session_user))
 ), paths(origin,node,visited,depth,invalid) as (
   select name,name,array[name],0,false from roster
   union all
   select p.origin,dep.name,p.visited||dep.name,p.depth+1,
          dep.name=any(p.visited) or parent.name is null
   from paths p join roster r on r.name=p.node
   cross join lateral jsonb_array_elements_text(r.predecessors) dep(name)
   left join roster parent on parent.name=dep.name
   where not p.invalid
 )
 select r.name,r.artifact,r.predecessors,
        case when not bool_or(p.invalid) then 1+max(p.depth) end
 from roster r join paths p on p.origin=r.name
 group by r.name,r.artifact,r.predecessors order by 4 nulls last,1
$$;
revoke all on function agcol004.peer_provisioning() from public,anon,authenticated;
do $grant$
declare member record;
begin
 for member in select principal from agcol004.duty_matrix loop
   execute format('grant execute on function agcol004.peer_provisioning() to %I',member.principal);
 end loop;
end $grant$;