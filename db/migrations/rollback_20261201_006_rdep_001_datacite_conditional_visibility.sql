BEGIN;
-- Suspend first, then remove the conditional reader exposure.
UPDATE comind.cm_research_providers SET mode='DISABLED',authorization_state='suspended'
  WHERE id='datacite' AND (mode<>'DISABLED' OR authorization_state<>'suspended');
ALTER POLICY rdep_001_provider_read ON comind.cm_research_providers USING (id='crossref');
COMMIT;
