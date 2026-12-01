BEGIN;
DROP POLICY IF EXISTS rdep_001_ref_read ON comind.cm_research_refs;
CREATE POLICY rdep_001_ref_read ON comind.cm_research_refs FOR SELECT TO comind_research_operator USING (
 (metadata->>'provider'='crossref' AND metadata->>'rights'='unknown_metadata_only')
 OR (
   metadata->>'provider'='datacite'
   AND metadata->>'metadata_rights'='DataCite_deposited_metadata_CC0'
   AND metadata->>'linked_work_rights' IN ('CC_BY_ND_4_0_displayed','unknown_no_fetch')
   AND metadata->>'automatic_ingestion_allowed'='false'
   AND source_kind='paper' AND authority_level='unverified' AND lifecycle_status='candidate'
   AND EXISTS (
     SELECT 1 FROM comind_pm.pm_research_sessions s
     JOIN comind_pm.pm_links l ON l.id=source_link_id AND l.project_id=s.project_id
       AND l.metadata->>'research_session'=s.session_key
       AND l.metadata->>'producer'='RDEP-001'
     WHERE s.id=research_session_id AND s.project_id='ff0189b5-6733-4ef9-b6ed-e9729c3cd54f'::uuid
       AND s.actor='RDEP-001' AND s.status='complete' AND s.projection_status='synced'
   )
 )
);
COMMIT;
