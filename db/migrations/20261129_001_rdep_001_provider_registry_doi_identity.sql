BEGIN;

CREATE TABLE IF NOT EXISTS comind.cm_research_providers (
  id text PRIMARY KEY,
  endpoint text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('FREE_ONLY', 'DISABLED')),
  authorization_state text NOT NULL CHECK (authorization_state IN ('active', 'suspended', 'revoked')),
  incremental_cost_usd numeric(12,6) NOT NULL CHECK (incremental_cost_usd >= 0),
  paid_fallback boolean NOT NULL DEFAULT false,
  free_entitlement_verified boolean NOT NULL DEFAULT false,
  terms_evidence_url text NOT NULL,
  entitlement_evidence_url text NOT NULL,
  verified_at timestamptz NOT NULL,
  review_due_at timestamptz NOT NULL,
  CHECK (review_due_at > verified_at)
);

REVOKE ALL ON TABLE comind.cm_research_providers FROM PUBLIC;
REVOKE ALL ON TABLE comind.cm_research_providers FROM anon, authenticated;

INSERT INTO comind.cm_research_providers (
  id, endpoint, mode, authorization_state, incremental_cost_usd, paid_fallback,
  free_entitlement_verified, terms_evidence_url, entitlement_evidence_url,
  verified_at, review_due_at
) VALUES (
  'crossref', 'https://api.crossref.org/works', 'FREE_ONLY', 'active', 0, false,
  true,
  'https://www.crossref.org/documentation/retrieve-metadata/rest-api/',
  'https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/',
  now(), now() + interval '7 days'
) ON CONFLICT (id) DO NOTHING;

-- Research DOI identity only. Non-DOI document identifiers, including
-- historical versions and internal references, retain their existing rules.
CREATE UNIQUE INDEX IF NOT EXISTS cm_research_refs_doi_uidx
  ON comind.cm_research_refs (lower(document_identifier))
  WHERE document_identifier ~* '^10[.][0-9]{4,9}/';

COMMIT;
