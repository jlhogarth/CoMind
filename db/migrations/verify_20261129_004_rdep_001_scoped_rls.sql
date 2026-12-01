DO $$
BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE policyname LIKE 'rdep_001_%') <> 10 THEN
    RAISE EXCEPTION 'RDEP-001 expected ten scoped RLS policies';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='comind.cm_research_providers'::regclass) THEN
    RAISE EXCEPTION 'RDEP-001 provider registry RLS disabled';
  END IF;
END
$$;
BEGIN;
SET LOCAL ROLE comind_research_operator;
SELECT id FROM comind.cm_research_providers WHERE id='crossref';
SELECT count(*) FROM comind.cm_research_refs WHERE document_identifier='10.23939/acps2022.02.083';
ROLLBACK;
