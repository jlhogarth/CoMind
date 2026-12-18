# Recover a private CoMind register

Scope is #646, private Development and Test. This is an offline projection for the owner. No live activation or authority is carried inside the register.

1. Retrieve the private JSON and independent canonical digest from the RunBook. Use a private local directory. Never add the register, work database or individual chat URLs to the repository.
2. Run `python3 scripts/governance_outcomes/restore_register.py` with three positional arguments, the register file, the recorded digest and the private parent directory. The digest covers the JSON body excluding its digest field, serialized using runtime.digest. An attached digest alone cannot authenticate the source.
3. A second invocation with identical input must verify all records without adding a revision. Each digest has an isolated journal. An interrupted restore reuses a verified prefix. On mismatch, preserve the evidence and reconcile the source before considering a new revision. No record enters the executable assignments table.
4. For each open operation, refresh the actual owner's branch, checks, current authority, decision and active lease. A title or historical reply cannot supply an assignment or permission. Missing links, conflicting owners, uncertain effects, prior delivery and changed revisions require reconciliation. A supporting chat never replaces an explicitly bound original return destination.
5. Only pass receipts read independently from trusted services into pilot_holds. Its structural checks do not authenticate input. Require native activation and continuation evidence, initial automatic claim, committed interruption, different worker with stale fencing, qualified independent review of the same digest, one confirmed original-chat message after replay, and stop verification. The existing Foundry owner retains live admission.
6. next_inspection only selects one unpaid CI read for consideration. It cannot delegate or dispatch. An active lease, any unresolved pilot check or a per-operation hold blocks selection. Require fresh cost review with Joseph before any non-Foundry paid API work, even if a ledger or provider reports headroom. Keep the independent Test budget and release controls in effect.

Rollback by discontinuing import and reverting these additions. Preserve prior receipts and active owner holds. Run the Python discovery suite in this directory to exercise interruption, duplicate and tamper handling.

## FORGE to return outbox boundary

`forge_relay.propose` is a read-only eligibility step, not a return transport. Supply the existing lane owners' independently authenticated readbacks for the exact Test authority, recovered output, qualified independent ACCEPT, bound original conversation, and outbox plus consumer state. Do not infer absence from a missing readback. An already confirmed return stays closed even if the grant is renewed. A pending or ambiguous return is held for reconciliation, not replayed.

The proposal contains only task, origin, output digest and a stable task-and-origin return key. A changed digest cannot create a second key for the same task. Before wiring it to #491, verify the live enrollment and enforce the same key atomically at the existing outbox. Recover by re-reading canonical outbox and consumer receipts; never derive a new key for a retry. A real Test activation must use a fresh authorized assignment, separate reviewer and registered return identity, without replaying the completed FORGE pilot.
