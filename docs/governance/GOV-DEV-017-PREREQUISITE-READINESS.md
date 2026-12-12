# GOV-DEV-017 | CoMind Application Development Contract amendment

Effective December 11, 2026 (Indiana) by Joseph Hogarth's direction. Applies to all current and future Development/Test lanes, agents, scheduled jobs and resumed work. Incorporated into the [Development Environment Contract](COMIND-DEVELOPMENT-ENVIRONMENT-CONTRACT.md) v1.7. Source: COMIND-PREREQUISITE-READINESS-DIRECTIVE in the [Development RunBook](https://docs.google.com/document/d/1FSDEuwFWxPIVE3i8M0rERBxOVD21wSGIsam1gR774Xk/edit). This governs conduct. Runtime enforcement requires separate evidence.

## Discovery and preparation

1. At intake trace acceptance, recovery and cleanup back to their inputs. Record each known prerequisite, consumer, owner, required scope, readiness check and latest useful time in the existing lane. Repeat on discovery, scope changes and resumption. Apply the same rule recursively to provisioning itself. Break cycles by isolating an independently verifiable step or escalate the specific conflict.
2. As soon as a required object is identified, check ownership, freshness and collisions. Reuse a suitable object. Otherwise start its authorized creation immediately when its own dependencies are verified. Run independent preparation and checks in parallel when safe. Prioritize long lead times. Coordinate shared writes through one owner and stable operation key. Never wait for the consuming phase to start preparation.
3. For any lane that will need a Test worker or scoped authorization, establish both early. Verify a running worker with a harmless task through the intended queue and a durable receipt. Verify the intended principal, target, operation, limits and expiry through a safe scoped check. Prepare renewable access early when permitted and obtain short-lived grants within their usable window. Request unavoidable decisions as soon as known. No speculative resources, permission expansion, unapproved spend, external effects outside scope or Production changes.

## Admission and recovery

4. Before any dependent development work, require current passing evidence for **every** prerequisite at its intended entry point. Check applicable source and revision, identity, runtime, data and schema, funding, trigger, storage, acceptance surface and recovery path. Include the protected mobile URL for iPhone acceptance. A plan, configuration, successful creation or mock cannot prove live readiness.
5. In the owning evidence record distinguish planned, created or reused, verified, blocked and stale. Record target, revision, principal and scope, check, time, result, evidence link and expiry or invalidation condition without secrets. Reuse current matching proof. Invalidate affected results after drift, expiry, uncertain effects or changed inputs. Reconcile provider state before any bounded retry.
6. Missing, stale, failed or unknown evidence holds only the dependent steps. If discovered mid-work, pause affected work and reassess earlier outputs. Record the exact blocker, owner, last verified state, next action, wake condition and proof still needed in the RunBook. Continue independent work immediately. Recheck before resuming. Release temporary resources when authorized and no longer needed.

## Acceptance examples

- A healthy worker with an expired grant cannot start the protected task. Independent fixture preparation proceeds if its own checks pass.
- Two lanes need the same destination. One owner creates it once. Each consumer verifies its own scope before use.
- A create response is lost. Read back by operation key and verify the existing object before considering another write.
- A preview changes revision. Prior mobile proof becomes stale. Verify the new protected route before relying on it.
