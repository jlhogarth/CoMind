-- Test operator diagnostic. Zero rows means no findings among enrolled principals.
-- Never count an unsupported assignment as dispatchable.
with checks as (
 select p.display_name,a.enabled,p.status,p.authority_ceiling,
 has_schema_privilege(a.principal,'agcol004','usage') schema_ok,
 has_function_privilege(a.principal,'agcol004.read_inbox()','execute') inbox_ok,
 has_function_privilege(a.principal,'agcol004.read_feedback()','execute') feedback_ok,
 has_function_privilege(a.principal,'agcol004.work_private(uuid,bigint,uuid,text)','execute') work_ok,
 has_function_privilege(a.principal,'agcol004.private_contract(uuid)','execute') contract_ok,
 not has_table_privilege(a.principal,'agcol004.private_output','insert') isolated
 from agcol004.agent_principal a join comind.cm_foundry_agent_profile p using(profile_id)
)
select * from checks where (enabled and status='active' and authority_ceiling='C1' and schema_ok and inbox_ok
 and feedback_ok and work_ok and contract_ok and isolated) is not true;
