"use client";

import { useState } from "react";
import { confirmTestEligibility, type TestConsentDecision } from "../../lib/ger-005-test/consent-readback";
import { getBrowserSupabaseClient } from "../../lib/supabase/browser";

export function EligibilityReadback({ decision }: { decision: TestConsentDecision }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function checkEligibility() {
    setBusy(true);
    setMessage("");
    try {
      const { data, error } = await getBrowserSupabaseClient().rpc("cm_ger005_test_twin_eligibility");
      if (error) throw error;
      const item = confirmTestEligibility(data, decision);
      setMessage(item
        ? `1 eligible fictional item. Corrected Atlas release date ${item.itemValue}. Source ${item.sourceRef}.`
        : "0 eligible fictional items.");
    } catch {
      setMessage("Eligibility could not be verified. Refresh the page and check again.");
    } finally {
      setBusy(false);
    }
  }

  return <section>
    <h2>Fictional Test eligibility</h2>
    <button type="button" disabled={busy} onClick={() => void checkEligibility()}>Check fictional eligibility</button>
    <p role="status">{busy ? "Checking the current decision." : message}</p>
  </section>;
}
