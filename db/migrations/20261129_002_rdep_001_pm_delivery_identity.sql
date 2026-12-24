BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS pm_links_rdep_001_source_uidx
  ON comind_pm.pm_links (project_id, external_id)
  WHERE system='external'
    AND link_type='external_reference'
    AND metadata->>'producer'='RDEP-001';
COMMIT;
