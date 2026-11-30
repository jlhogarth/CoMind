BEGIN;
-- Same role, provider, rights, lifecycle and unverified authority boundary.
-- Reuse the existing standard category rather than misclassify metadata as paper.
ALTER POLICY rdep_001_ref_insert ON comind.cm_research_refs
  WITH CHECK (
    metadata->>'provider'='crossref'
    AND metadata->>'rights'='unknown_metadata_only'
    AND authority_level='unverified'
    AND lifecycle_status='candidate'
    AND (
      (source_kind='paper' AND metadata->>'provider_type' IN ('journal-article','proceedings-article'))
      OR (source_kind='standard' AND metadata->>'provider_type'='standard')
    )
  );
COMMIT;
