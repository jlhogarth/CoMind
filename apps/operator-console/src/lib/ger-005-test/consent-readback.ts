export type TestConsentDecision = {
  event_id: string;
  decision: "allow" | "deny";
  decided_at: string;
};

export function currentTestConsent(value: unknown): TestConsentDecision | null {
  if (!Array.isArray(value) || value.length > 1) throw new Error("Ambiguous Test consent readback.");
  if (value.length === 0) return null;
  const row = value[0] as Partial<TestConsentDecision> | null;
  if (!row || typeof row.event_id !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.event_id)
    || !["allow", "deny"].includes(row.decision ?? "")
    || typeof row.decided_at !== "string" || !Number.isFinite(Date.parse(row.decided_at))) {
    throw new Error("Invalid Test consent readback.");
  }
  return { event_id: row.event_id, decision: row.decision as "allow" | "deny", decided_at: row.decided_at };
}

export function confirmTestConsentWrite(written: unknown, readback: unknown, expected: "allow" | "deny") {
  const event = currentTestConsent(written);
  const current = currentTestConsent(readback);
  if (!event || !current || event.decision !== expected
    || current.event_id !== event.event_id || current.decision !== event.decision
    || current.decided_at !== event.decided_at) {
    throw new Error("The decision could not be confirmed as current. Refresh before deciding again.");
  }
  return current;
}

export function confirmTestEligibility(value: unknown, expected: TestConsentDecision) {
  confirmTestConsentWrite([expected], value, expected.decision);
  const [{ item_value, source_ref }] = value as [{ item_value: unknown; source_ref: unknown }];
  if (item_value === null && source_ref === null) return null;
  if (expected.decision !== "allow" || typeof item_value !== "string"
    || !/^\d{4}-\d{2}-\d{2}$/.test(item_value)
    || typeof source_ref !== "string" || source_ref.trim() === "") {
    throw new Error("Invalid Test eligibility readback.");
  }
  return { itemValue: item_value, sourceRef: source_ref };
}

export function readTestEligibility(value: unknown) {
  const decision = currentTestConsent(value);
  return { decision, item: decision ? confirmTestEligibility(value, decision) : null };
}
