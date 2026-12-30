# Foundry-native execution and acceptance (#643)

The Foundry is the durable coordination and evidence system. A Foundry agent's work does not require a return to a particular ChatGPT conversation. AED owns native conversation return separately. This does not rewrite prior immutable assignment terms, release approvals, or receipts.

## Least-cost path

1. Keep AGCOL-004's existing scope/inbox transport and exact operator holds; a matching inbox row only proves delivery, not consumption or agent execution.
2. Request a fresh bounded task (no origin-chat dependency) through the independent #648 decision lane. Preserve its exact request, capability, target, owner, expiry, and cost ceiling. Never reuse an expired decision horizon or synthesize a decision with a privileged SQL session.
3. Use the existing isolated FORGE and PROOF identities and immutable run pair. A fresh reviewer qualification and signed task-specific ballot remain required. Do not dispatch while fresh-admission migration, trust, scope or review gates are absent. The pinned reviewer verifier remains unchanged.
4. Demonstrate interruption, reclaim, one durable output, revoked grant, independent acceptance on its exact digest, and readback using `verify-native-completion.sql`. This query is intentionally read-only, returns no draft or evidence text, and works against the pre-migration schema without claiming old admissions are fresh. Run it with exact authorized task and request IDs only. A matched receipt-chain status requires every predicate to be true; missing or inaccessible data does not prove completion. It is an evidence cross-check, not a signature verifier or release authorization. Retain the separate signed-envelope verification and original run evidence.
5. Independently reconcile each required downstream release against its exact preauthorized source event, recipient task/profile and digest. A result accepted by PROOF is not a downstream release receipt. A receiving agent must independently prove pickup and its own effect. Do not create new delivery scope as a side effect of verification.
6. Record exact evidence in the canonical Development RunBook and surface decisions in the private Foundry console. The check does not dispatch, repair, grant, publish or send chat messages.

## Google Bridge

Reuse the #657 scope for Google operations that it actually authorizes. Its read-only proof is not credential or write authorization for a different workflow or agent. A proposed separate authenticated runtime or signer adapter must bind its own identity and exact revision to the same #648 authorization and private receipts; verify deny, interruption, replay and readback before enabling it. Do not use personal credentials or substitute Google read access for the independent reviewer. No new paid provider is needed to exercise the verification path.

## Acceptance boundary

This is a native readback contract, not deployment or full workforce commissioning. Keep the existing #643 PR and the #648 authority lane separate. A fresh authorized live assignment, real independent qualification and acceptance, and required downstream effect are still necessary before Foundry operational acceptance. No Production use.
