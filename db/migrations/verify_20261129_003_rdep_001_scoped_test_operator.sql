DO $$
BEGIN
  IF NOT has_table_privilege('comind_research_operator','comind.cm_research_providers','SELECT')
    OR NOT has_table_privilege('comind_research_operator','comind.cm_research_refs','SELECT')
    OR NOT has_table_privilege('comind_research_operator','comind_pm.pm_links','INSERT')
    OR has_table_privilege('comind_research_operator','comind.cm_org','SELECT')
  THEN
    RAISE EXCEPTION 'RDEP-001 scoped operator grants differ from contract';
  END IF;
END
$$;
BEGIN;
SET LOCAL ROLE comind_research_operator;
SELECT id FROM comind.cm_research_providers WHERE id='crossref';
ROLLBACK;
