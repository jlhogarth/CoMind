import assert from "node:assert/strict";
import test from "node:test";
import { currentTestConsent, confirmTestConsentWrite } from "../src/lib/ger-005-test/consent-readback";

const allow = { event_id: "11111111-1111-4111-8111-111111111111", decision: "allow", decided_at: "2026-11-29T23:00:00.000Z" };
const deny = { event_id: "22222222-2222-4222-8222-222222222222", decision: "deny", decided_at: "2026-11-29T23:00:01.000Z" };

test("a concurrently superseding denial cannot confirm an earlier allow", () => {
  assert.throws(() => confirmTestConsentWrite([allow], [deny], "allow"), /could not be confirmed/);
  assert.deepEqual(currentTestConsent([deny]), deny);
});

test("confirmation requires the exact persisted event and expected decision", () => {
  assert.deepEqual(confirmTestConsentWrite([allow], [allow], "allow"), allow);
  for (const rows of [[], [deny], [{ ...allow, decided_at: deny.decided_at }]]) {
    assert.throws(() => confirmTestConsentWrite([allow], rows, "allow"));
  }
  assert.throws(() => confirmTestConsentWrite([allow], [allow], "deny"));
});

test("malformed and ambiguous readbacks cannot become displayed consent", () => {
  assert.equal(currentTestConsent([]), null);
  for (const value of [null, {}, [null], [allow, deny], [{ ...allow, decision: "approved" }],
    [{ ...allow, event_id: "unverified" }], [{ ...allow, decided_at: "unknown" }]]) {
    assert.throws(() => currentTestConsent(value));
  }
});
