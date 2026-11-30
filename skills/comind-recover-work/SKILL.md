---
name: comind-recover-work
description: Recover interrupted CoMind development from durable evidence. Use for Reasoning Failed, Stopped thinking, lost context or conversation, resume from checkpoint, uncertain remote writes, stale PR heads, permission failures, or conflicting lane ownership. Reconcile RunBook, capsule, issue, branch, PR, CI and provider readback before continuing.
---

# Recover CoMind work

1. Identify interrupted objective, issue, branch, PR, environment, last checkpoint and authority. Never invent missing state.
2. Read current `AGENTS.md`, Continuous Excellence contract, latest Development RunBook and Continuity Capsule, then relevant issue, remote head, CI and provider receipts. Consult [canonical references](references/canonical.md). Record unavailable sources explicitly.
3. Compare exact commit and tree, timestamps, ownership, status and external effects. Mark each fact verified, mixed or uncertain. Bind local tests to the tested tree, never a later head by assumption.
4. Classify stages completed, incomplete or ambiguous. Before any retry, query the provider using stable request ID, idempotency key, object identity or digest. Block blind replay on uncertain effects. Resolve ownership conflicts before writes.
5. Pick the smallest safe action. Continue within existing authority when evidence and duplicate protection permit. Block the affected write on missing permissions, unresolved ownership, paid or Production boundary. Continue safe read-only reconciliation.
6. Journal recovery and material continuity changes in the canonical RunBook; create an immutable successor capsule linked to its predecessor when state changes. Read back durable writes. Report checkpoint, uncertainty, next action and blocker. Consider a regression control when warranted.

Follow [recovery-state contract](references/state-contract.md). Run `python3 scripts/evaluate.py` on the [synthetic fixtures](references/fixtures.json) for local evaluation. The [NCAP checkpoint example](references/ncap-checkpoint.md) demonstrates read-only reconciliation; refresh sources before operational use.

Trigger examples: “Reasoning Failed; resume NCAP-001”; “The upload succeeded but the journal write failed”; “The PR changed since the 28-test checkpoint”; “I lost repository permission”; “Two chats claim issue #590.”
