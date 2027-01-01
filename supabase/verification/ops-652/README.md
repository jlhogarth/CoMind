# OPS-CRON-001 isolated scheduler regression

Issue [#652](https://github.com/jlhogarth/CoMind/issues/652), draft [PR #653](https://github.com/jlhogarth/CoMind/pull/653), owner branch `ops/652-test-scheduler-guard`, baseline `103b2346e182f8077b5f7eeab23890b580c4cc90`. The delivery predicate comes from [PR #645](https://github.com/jlhogarth/CoMind/pull/645) at `883f0bae20601f2260a5bfc5b69881c38eb75714`.

## Run

From the repository or the extracted reproduction package, with Node 24 and npm:

```sh
npm ci --prefix supabase/verification/ops-652 --no-audit --no-fund
node --test supabase/verification/ops-652/regression.test.mjs
```

The dependency is locked to PGlite 0.3.14 (PostgreSQL 17.5). npm needs cached packages or registry access to install it. The tests run inside in-memory PostgreSQL, with a synthetic `cron` catalog and manually stepped ticks. They execute the actual three owner-lane SQL migrations against the fixture. The unsafe cast is a reduced, materialized query that deterministically reproduces PostgreSQL error 22P02 on unrelated Branding text. The guarded delivery fixture reproduces the owner's CASE predicate and tests its expected route, without importing private assignments. The suite requires no database URL, model, provider credentials or scheduler process.

## Behavior and evidence

- The third consecutive matching fingerprint creates the existing AED `escalate` event. The fifth causes an active same-owner job to be suspended when its current streak is observed. Repeated scans do not replay earlier run events. Different failures and a subsequent success break a matching streak.
- Healthy jobs keep running. Future jobs under the same scheduler owner are discovered from the catalog without job-specific policy. Pending newer work, a changed command or a superseding success can defer or prevent stale containment. A poller can observe more than five failures in a backlog. The 1,048-result fixture demonstrates this boundary without replaying 1,048 real jobs.
- Containment stays latched. The scheduler owner records an operator hold through `ops_guard.set_operator_hold`. Clearing it leaves the job inactive. For a guard pause, `ops_guard.resume_reconciled` requires the current pause run, the SHA-256 of the current command, the reconciliation disposition (`no_effect` or `effect_reconciled`) and an evidence reference. The owner establishes effect and repair evidence independently before recording the attestation. Resume records one receipt and resets the streak after actuation readback. Direct privileged cron changes can bypass the API until the next scan. Existing inactive jobs remain inactive and are never adopted as guard pauses.
- If the supported actuator fails or the job belongs to a visible different owner, health records a fault and keeps failure observations for AED. Discovery and actuation depend on catalog visibility and a supported owner. Cross-provider acceptance remains separate under [AED-APP-002 #598](https://github.com/jlhogarth/CoMind/issues/598).
- Keep the existing AED Intervention Watch schedule, incident dedupe and heartbeat/inventory checks. For #652 warning selection after the migration's `ops_guard.pulse.identical_policy_since`, use rows with `kind='escalate' AND identical=3`. Keep `kind='paused'` actionable as a later distinct transition, retain pre-upgrade event history and require business readback before recovery closure. Use `held_reactivation` as evidence of an out-of-band actuation. The regression verifies the database event contract. The independent end-user notification receipt remains a hosted acceptance check.

## Owner handoff

Apply the patch on the existing #653 head. The draft is currently reported unmergeable, so reconcile against main before landing or using migration CI. Confirm migration ordering and catalog visibility on the exact Test target. In a separately authorized Test deployment, apply the new migration transactionally after the two existing migrations, run `supabase/verification/ops_652_verify.sql`, and verify the AED rule and an independent controlled receipt. The new migration registers no schedule. Retain the two existing historical migrations and the incident ledger. If rollback is required, restore the prior inspector on Test and preserve all existing holds, receipts and paused schedules. Reconcile any pending paused incident before changing its state.
