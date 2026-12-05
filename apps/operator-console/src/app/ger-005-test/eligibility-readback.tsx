"use client";

import { useEffect, useRef, useState } from "react";
import { readTestEligibility, type TestConsentDecision } from "../../lib/ger-005-test/consent-readback";
import { getBrowserSupabaseClient } from "../../lib/supabase/browser";

export function EligibilityReadback({ onDecisionRead }: { onDecisionRead: (decision: TestConsentDecision | null) => void }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => {
    pending.current?.abort();
    clearTimeout(expiry.current);
  }, []);

  async function checkEligibility() {
    const request = new AbortController();
    pending.current = request;
    clearTimeout(expiry.current);
    setBusy(true);
    setMessage("");
    try {
      const { data, error } = await getBrowserSupabaseClient()
        .rpc("cm_ger005_test_twin_eligibility").abortSignal(request.signal);
      if (request.signal.aborted) return;
      if (error) throw error;
      const { decision, item } = readTestEligibility(data);
      onDecisionRead(decision);
      if (item) {
        const checked = new Date().toLocaleTimeString();
        setMessage(`At ${checked}, 1 eligible fictional item. Corrected Atlas release date ${item.itemValue}. Source ${item.sourceRef}.`);
        expiry.current = setTimeout(() => setMessage("Check again for current eligibility."), 60_000);
      } else {
        setMessage("0 eligible fictional items.");
      }
    } catch {
      if (!request.signal.aborted) setMessage("Eligibility could not be verified. Refresh the page and check again.");
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <section>
    <h2>Fictional Test eligibility</h2>
    <button type="button" disabled={busy} onClick={() => void checkEligibility()}>Check fictional eligibility</button>
    <p role="status">{busy ? "Checking the current decision." : message}</p>
  </section>;
}
