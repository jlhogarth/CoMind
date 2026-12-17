BEGIN;
-- Conditional visibility only. The row stays DISABLED/suspended until a
-- separately checked Test activation; no dispatch or new principal here.
ALTER POLICY rdep_001_provider_read ON comind.cm_research_providers
  USING (
    id='crossref'
    OR (id='datacite' AND mode='FREE_ONLY' AND authorization_state='active'
        AND incremental_cost_usd=0 AND paid_fallback=false
        AND free_entitlement_verified=true AND verified_at<=now() AND review_due_at>now())
  );
COMMIT;
