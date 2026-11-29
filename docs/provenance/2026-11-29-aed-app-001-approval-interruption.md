# AED-APP-001 | Approval interruption recovery

Issue: https://github.com/jlhogarth/CoMind/issues/596
Authority: Joseph's November 29, 2026 request and existing L4A for bounded Development/Test.
Tier: T2 for Test/provider writes and cross-agent state. The repository-only planner is T1. No Production, paid, or broadened permission change.

## Incident and verified state

Joseph reported that a migration Allow prompt expired during a brief absence. The exact prompt source, target action, and platform audit identifier are unavailable in this lane. Supabase app permission readback was already `Allow all actions`; that observation does not explain the prompt. Supabase Test migration list readback showed all four RDEP migrations present. RDEP protected hosted proof passed at https://github.com/jlhogarth/CoMind/actions/runs/46236016854 . CE signal `2a3e6f50-b14d-4a7e-9889-c0e6266e158f` and triage event `240dddb0-695c-4991-ad50-6c1ae09a304a` preserve the friction. The Development RunBook records recovery and source links.

## Surface inventory and binding status

| Surface | Observed capability | Current binding and gap |
| --- | --- | --- |
| CoMind conversation lanes | Cross-conversation contract invocation in the Development Environment Contract | Agent guidance applies when canonical contract is retrieved. It cannot rewrite historical chats or independently wake dormant chats. |
| CE-002 recovery | Durable capsule, RunBook, source reconciliation, authority state, pending approvals in `server/src/continuous-excellence/recovery.ts` | Optional planner input now exposes an interruption plan in the read-only resolution. Existing provider callers do not yet supply it, and no actuator dispatches retries from this result. |
| AED management plane | L4A CLEAR/RECOVER semantics and bounded WAITING/BLOCKED/ESCALATED states | Documentation now defines expired-prompt recovery. Always-on controller dispatch remains separately gated by verified runtime deployment. |
| RDEP Test database | Four migrations and provider readback verified; scoped SQL role and hosted consumer proof | Specific interruption resolved. Do not replay migrations on the basis of prompt expiry. |
| GitHub Actions | Exact-head hosted proof and independently read consumer job in RDEP | CI jobs run without Joseph catching a prompt after dispatch. Provider or repository permissions can still impose platform gates. |
| Browser and third-party consent | Governed browser has scoped authorization and bounded jobs | MFA, consent, security confirmation and account control remain human/platform gates. No universal silent acceptance is available. |

This is a representative code and provider inventory, not a claim that every CoMind process has been audited or bound. Additional call-site adoption must be tracked by owner and proved with actual interruption and resume evidence.

## Shared plan and safe rollout

`planApprovalInterruption` is deterministic and side-effect-free. It accepts a durable operation ID, resolved authority, platform-confirmation state, authoritative provider readback, idempotency, retry budget and independent-work availability. Completed readback prevents replay. Confirmed non-application permits only bounded idempotent retry. Uncertain effect or platform boundary requires reconciliation; genuine platform confirmation requires escalation of the affected action while independent L4A work can continue. The gate neither grants authority nor executes a retry.

Next runtime bindings: CE callers and AED intervention/outbox; provider adapters with stable idempotency keys; Operator Console blocked-action and wake projection; interruption acceptance in isolated Test. Each should get its own owner, issue/branch/PR, exact-head CI and durable provider readback. Avoid a global permission expansion. For a recurring platform prompt, capture its exact originating tool, action identifier, text, expiration and audit reference, then route to the narrow supported platform path.

## Risks and recovery

An incorrect `not_applied` observation could cause duplicate effects. Adapters must prove readback identity and idempotency before invoking the planner's retry decision. A platform confirmation cannot be treated as mere UI friction. On uncertainty, stop that write and continue independent work. Roll back the repository change through a revert; no Test schema or Production resource is changed by this PR.

Verification: CI workflow `aed-app-001-approval-recovery.yml` builds TypeScript and runs deterministic boundary tests. It proves planner logic, not an end-to-end resumed provider transaction.
