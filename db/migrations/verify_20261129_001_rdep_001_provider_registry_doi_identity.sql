DO $$
DECLARE
  profile comind.cm_research_providers%ROWTYPE;
  duplicate_groups integer;
  public_grants integer;
BEGIN
  SELECT * INTO profile FROM comind.cm_research_providers WHERE id='crossref';
  IF NOT FOUND OR profile.endpoint <> 'https://api.crossref.org/works'
     OR profile.mode <> 'FREE_ONLY' OR profile.authorization_state <> 'active'
     OR profile.incremental_cost_usd <> 0 OR profile.paid_fallback
     OR NOT profile.free_entitlement_verified OR profile.review_due_at <= now()
  THEN
    RAISE EXCEPTION 'RDEP-001 provider profile missing, stale or unsafe';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname='comind'
      AND tablename='cm_research_refs' AND indexname='cm_research_refs_doi_uidx'
  ) THEN
    RAISE EXCEPTION 'RDEP-001 DOI identity index absent';
  END IF;

  SELECT count(*) INTO duplicate_groups FROM (
    SELECT lower(document_identifier)
    FROM comind.cm_research_refs
    WHERE document_identifier ~* '^10[.][0-9]{4,9}/'
    GROUP BY lower(document_identifier) HAVING count(*) > 1
  ) duplicates;
  IF duplicate_groups <> 0 THEN
    RAISE EXCEPTION 'RDEP-001 duplicate DOI identity groups: %', duplicate_groups;
  END IF;

  SELECT count(*) INTO public_grants
  FROM information_schema.role_table_grants
  WHERE table_schema='comind' AND table_name='cm_research_providers'
    AND grantee IN ('PUBLIC','anon','authenticated');
  IF public_grants <> 0 THEN
    RAISE EXCEPTION 'RDEP-001 provider registry has browser/public grants';
  END IF;
END
$$;
