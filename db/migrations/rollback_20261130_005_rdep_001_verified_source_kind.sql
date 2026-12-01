BEGIN;
-- Stop new standard inserts, preserve all canonical refs and source evidence.
ALTER POLICY rdep_001_ref_insert ON comind.cm_research_refs
  WITH CHECK (metadata->>'provider'='crossref' AND metadata->>'rights'='unknown_metadata_only'
    AND source_kind='paper' AND authority_level='unverified' AND lifecycle_status='candidate');
COMMIT;
