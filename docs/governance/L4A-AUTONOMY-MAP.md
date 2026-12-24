# L4A development autonomy

Development/Test review, 12 December 2026 · [Issue #646](https://github.com/jlhogarth/CoMind/issues/646) · [Outcome adapter](GOV-AUTONOMOUS-OUTCOMES.md)

An evidenced handoff can trigger a check for the next authorized action. The destination owner decides whether that action is still valid. A receipt conveys evidence only. Authority, identity, cost limits and the right to claim work come from their existing systems.

## What each management capability provides

The [management plane](l4a-management-plane.md) keeps ownership with the durable work item across chats, workers and interruptions. This inventory describes implementation and design scope. Recheck deployment and enrollment before relying on a host.

| Milestone | Use in a development run | Limit |
| --- | --- | --- |
| [MP-001](../provenance/2026-10-30-l4a-mp-001-management-plane.md) | Inspect the Operator Console projection of lane state, blockers and evidence. | A heartbeat cannot supersede a newer lane event. |
| [MP-002](../provenance/2026-10-30-l4a-mp-002-runtime-capability.md) | Read that projection with its dedicated server capability. | No authority to modify a lane or issue credentials. |
| [MP-003](../../server/lib/l4a-semantic-progress.js) | Detect a missed deadline or abandoned work using [verified progress events](../../server/lib/aed-liveness.js). | Polls and conversational activity cannot reset progress. |
| [MP-004](../../server/lib/l4a-lane-actuator.js) | Select EXECUTE, WAIT, BLOCK, ESCALATE, UNAVAILABLE or COMPLETE. Preserve the deterministic operation key. | EXECUTE requests a canonical lease. The envelope alone proves neither acquisition nor an effect. |
| [MP-005](L4A-MP-005-AUTOMATION-HOST-BINDING.md) | Coarse supervisor and recovery sweeps can revisit stalled work. | Both historical hosts were paused at the December 12 readback. Do not assume an hourly wake or start a competing scheduler. |
| [MP-006](../../server/lib/l4a-repair-return.js) | Verify semantic repair, attempt return and report the exact failure if the original conversation cannot resume. | Recovery relinquishes implementation ownership after repair. |
| [MP-007](../provenance/2026-11-01-l4a-mp-007-lane-conversation-registry.md) | Resolve an active originating conversation from the canonical binding ledger. | A missing or retired binding blocks that return. |
| [MP-008](../provenance/2026-11-01-l4a-mp-008-conversation-title-history.md) | Track title changes against the registered identity. | Never route by title alone. |
| [MP-009](../provenance/2026-11-01-l4a-mp-009-founder-lane-census.md) | Review ownership, continuity, next actions and return outcomes in the founder census. | Refresh stale records against the timeline and provider. |
| [MP-010](../provenance/2026-11-01-l4a-mp-010-return-aware-census.md) | Classify explicit blockers and unavailable returns as waiting before age-based classification. | Recent recovery activity cannot establish that a blocked lane can run. |

## How to continue from evidence

1. Reconstruct the work key, owner, issue, branch, PR, current revision, expected evidence and next action. Reconcile the RunBook and [continuity capsule](continuous-excellence-contract.md) against the provider. Treat messages, notes, timers and signed events as prompts to read authoritative state.
2. Validate the predecessor result against that exact assignment. Reject stale, partial or unrelated receipts. Recheck owner pause, revision, dependencies, collision, freshness, authority and cost under [the environment contract](COMIND-DEVELOPMENT-ENVIRONMENT-CONTRACT.md) and [GOV-DEV-017](GOV-DEV-017-PREREQUISITE-READINESS.md). Advance independent work while one dependency waits.
3. For a governed mutation, require CLEAR, the canonical Foundry lease and a current fencing token immediately before the effect. The adapter's local claim covers repeatable CI reads only. Preserve one operation key through interruption. Read back uncertain outcomes before any retry. Hold unresolved effects, revocations and mandatory stops.
4. Verify the consumer's result independently. Record evidence, owner, next action and the precise wake condition or stop reason in the RunBook. Reevaluate the next eligible action in the same run. For a failed original return, use [AED-005](../architecture/aed-005-successor-conversation-continuity.md) only with verified durable state. Never race a pending return.

## Integration boundaries

| Owner | Evidence available at review | Next acceptance evidence |
| --- | --- | --- |
| [#646](https://github.com/jlhogarth/CoMind/pull/647) outcome delegation | [Hosted recovery](https://github.com/jlhogarth/CoMind/actions/runs/48933346431) restored a bounded read after interruption and checked CI. | Prove protected enrollment, provider delivery, independent receipt and revocation across real authenticated sessions. CI success alone cannot authorize a merge or release. |
| [#569](https://github.com/jlhogarth/CoMind/pull/606) Foundry | The RunBook records a bounded readiness exercise. The [Temporal design](../architecture/AED-002-TEMPORAL-DURABLE-LIVENESS.md) provides events and timers for recovery. | Verify fresh scoped worker readiness, lease, one authorized effect, replay suppression and shutdown before assuming resident execution. |
| [#643](https://github.com/jlhogarth/CoMind/pull/645) agent delivery and [#648](https://github.com/jlhogarth/CoMind/pull/649) owner control | RunBook checkpoints distinguish inbox delivery and operator controls from specialist execution. | Verify the intended recipient consumed the exact predecessor result, returned its artifact and honored pause. Preserve separate owner decisions. |
| [#630](https://github.com/jlhogarth/CoMind/pull/631) monitoring and [#640](https://github.com/jlhogarth/CoMind/pull/644) Chat | Coverage observations and certified archive branches provide scoped continuity inputs. | Verify the intended conversation resumed and obtain the required device receipt. A monitor cannot claim implementation ownership. |

Before calling a route unattended, update its [recovery registry](../evidence/aed-app-002-live-recovery-registry.json) and prove its own trigger, controlled interruption, durable recovery, independent consumer receipt and stop control under [AED-APP-002](../architecture/aed-app-002-live-recovery-acceptance.md). Keep Production, new spending, expanded permissions and security changes behind their existing gates.
