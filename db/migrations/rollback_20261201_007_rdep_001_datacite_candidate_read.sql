BEGIN;
DROP POLICY IF EXISTS rdep_001_ref_read ON comind.cm_research_refs;
CREATE POLICY rdep_001_ref_read ON comind.cm_research_refs FOR SELECT TO comind_research_operator
  USING (metadata->>'provider'='crossref' AND metadata->>'rights'='unknown_metadata_only');
COMMIT;
