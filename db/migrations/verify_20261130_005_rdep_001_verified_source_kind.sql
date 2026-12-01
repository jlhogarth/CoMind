BEGIN;
DO $$
DECLARE v_check text;
BEGIN
  SELECT with_check INTO v_check FROM pg_policies
  WHERE schemaname='comind' AND tablename='cm_research_refs' AND policyname='rdep_001_ref_insert'
    AND cmd='INSERT' AND roles=ARRAY['comind_research_operator']::name[];
  IF v_check IS NULL OR position('provider_type' in v_check)=0 OR position('standard' in v_check)=0
    OR position('unverified' in v_check)=0 OR position('unknown_metadata_only' in v_check)=0 THEN
    RAISE EXCEPTION 'RDEP source-kind policy is missing or incomplete';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='comind_research_operator'
    AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolcanlogin)) THEN
    RAISE EXCEPTION 'RDEP role authority changed';
  END IF;
END $$;
ROLLBACK;
