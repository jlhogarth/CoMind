DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname='comind_pm'
      AND tablename='pm_links' AND indexname='pm_links_rdep_001_source_uidx'
  ) THEN
    RAISE EXCEPTION 'RDEP-001 PM consumer delivery identity index absent';
  END IF;
  IF EXISTS (
    SELECT 1 FROM comind_pm.pm_links
    WHERE system='external' AND link_type='external_reference'
      AND metadata->>'producer'='RDEP-001'
    GROUP BY project_id, external_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'RDEP-001 duplicate PM consumer deliveries';
  END IF;
END
$$;
