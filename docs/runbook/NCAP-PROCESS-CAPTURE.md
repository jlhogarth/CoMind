# Native capability sweep and adoption | reusable process capture

Companion to GOV-001, GOV-DEV-016/017, AED-APP-002 and the Development Environment Contract. This is a development procedure, not a permission grant. Reuse the same issue, branch and PR for a capability lane. Retain known-good fallback and private canonical journal.

## Preconditions

- Read the active RunBook directive and current contract; identify existing lane, exact main/head, PR/CI, current Test route, relevant owner, scope and accepted evidence.
- Verify publisher source, date, exact artifact/version, documentation, generally available vs announced/preview, supported environments, entitlement, API limits, data retention and observed behavior.
- Name the custom component that could be removed or materially simplified and the dependency that must remain. Reject equivalent proposals without material benefit. Deduplicate by source/version/capability and changed availability or implication.
- Determine T0/T1/T2/T3 classification, authority, privacy and data governance. Do not use private evidence in public source. No Production, credentials, security changes, or paid route without applicable approval.
- Establish exact cost and limits before provider dispatch. Use the least costly adequate local deterministic test.

## Workflow and gates

1. **Discovery:** compare official release/docs and current code; record source URLs, stated availability, precise scope, unknowns and relevant owner. Unsupported marketing claim is not implementation evidence.
2. **Design:** map dependency edges and canonical source of truth; identify adapter boundary, feature negotiation, fallback, rollback, failure semantics and rate limits. Design separate provider candidate, CoMind acceptance and consumer receipt. Never invent IDs or configuration.
3. **Cost gate:** list current eligible grant/project, remaining balance, expiry, quota, purchase spillover, per-unit rates and maximum operation count, CI artifact/cache and egress, stop conditions, and authoritative meter. If uncertain, don't incur spend. Compare zero-incremental alternatives and expected benefit, request approval for incremental spend, never change billing.
4. **Implement:** feature off by default; pin versions; prefer native library interfaces rather than custom protocol reimplementation. Preserve existing authority checks, exact identity, idempotency and reconciliation. Add contract tests for both supported/unsupported paths. Keep unrelated lane changes out.
5. **Test:** test deterministic positive/negative paths; then actual or contract-verified boundary, including timeout, denial, lost acknowledgement, stale identity/fence, wrong origin, restart, duplicate attempts and cancellation with no late effect. Tests must distinguish transport/native result from acceptance. If CI or protected runtime is unavailable, retain reproducible local evidence and mark the remaining gate blocked.
6. **Live Test activation (owning route only):** verify current effective authorization and fiscal gate; exercise normal authenticated entry, scoped worker, independent reviewer, interruption and recovery, stop/revoke, exactly-one consumer receipt and protected HTTPS/mobile as applicable. Do not replay a known terminal assignment. Verify separate readback after each consequential operation. No synthetic fixture can establish this gate.
7. **Close:** exact commands, outputs, hashes, URLs, independent evidence, revised assumptions, actual costs vs estimates and rollback in standard docs and canonical private journal. Require exact-head CI and owner acceptance. Remove fallback only after compatibility and rollback are verified. If still blocked, hand off the next runnable action with owner, dependency, evidence and stop condition.

## Failure and workaround taxonomy

| Class | Safe response |
|---|---|
| Environment or TLS | Inspect logs, verify configured trust, use supported isolated runner only after cost gate; never weaken sandbox or TLS. |
| Unsupported/preview | Keep stable fallback, pin version and validate explicit negotiation, do not silently downgrade permissions. |
| Quota or cost unknown | Hold paid route; perform local work. Record exact billing scope, rate/limit source, requested cap, cheaper alternatives and benefit. |
| Ambiguous write, interrupted poll or lost ack | Reconcile durable identity and exact effect. Retry only read or authorized, verified-unapplied duplicate-safe action. |
| Incomplete retention/readback | Preserve canonical evidence, hold provider-dependent operation, verify server replacement and access before adoption. |
| Failed independent reviewer, stale authority or origin mismatch | Hold release; remit to owner, preserve evidence and regression; do not change benchmark or self-authorize. |
| Canonical journal blocked | Read active routing; retain local/owning-branch sanitized evidence, then append once to private journal using guarded revision and readback. No new ledger, no sensitive public workaround. |

## Reusable sweep prompt

> Check the current native capability reports and official release notes and implementation docs. Apply active RunBook and L4A. Report only material new or changed capability that can simplify an existing component. For each, recover prior owner and evidence, specify exact release date and version, primary URLs, availability and limitations, pricing/quota, unknowns, smallest zero-incremental Test, compatibility and rollback. Do not invoke paid inference or provision services. Distinguish source verification, contract/local tests, live Test and activation.

## Reusable implementation handoff

> Start from exact existing owner issue, branch and PR; reconcile prior accepted results and collisions. Implement a reversible adapter under existing governance, without broad permissions or new services. Run deterministic and actual-boundary tests, including denied scope, lost acknowledgement, restart, exact-once and stop. Record private canonical evidence, public sanitized docs, exact commands and outputs. If incomplete, identify responsible resolver, smallest next action, required evidence and resumption condition. Do not claim live acceptance based on static inspection or a provider's completion flag.

## Evidence envelope schema (field contract, not fabricated evidence)

| Field | Required meaning |
|---|---|
| source_urls, release_date, artifact_version | Publisher primary sources, version and actual announcement date |
| lane_issue, branch, pr, base_head, tested_head | Exact existing route and revisions from readback |
| capability, prior_component, owner | Measurable architectural impact and responsible integration lane |
| scope, tier, authority_ref, environment | Existing exact authorization; Test only unless separately approved |
| operation_id, native_binding, fence, origin | Canonical operation and verified provider/server/branch binding, never credentials |
| state | announced, source_verified, contract_verified, live_test_verified, or held; independent acceptance and delivery are separate fields |
| commands, outputs, evidence_refs, verification_time | Actual executions, result/digest and private or public references appropriate to audience |
| cost_scope, rate_source, units, estimate, actual, ceiling, stop | Documented units and meter; use unknown when unavailable, not zero |
| blockers, next_action, owner, rollback | Root cause, blast radius, resolution, condition for resuming and compensation |

Example usage: the #600 integration record in docs/provenance/2026-12-28-ncap-integration.md preserves a pinned SDK adapter candidate and a real isolated Test boundary, not a claim of deployed autonomous execution.
