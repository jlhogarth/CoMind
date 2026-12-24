# CoMind Agent Development Rules

## Test-only invariant and renewable execution authority (Founder directive, 2026-12-24)

CoMind technology and infrastructure exist exclusively in Development/Test. No Production environment exists. An agent must never claim, infer, or act as though Test approval, successful Test acceptance, L4A, a provider credential, delegation, or recovery authorizes creation of a Production environment or deployment to Production. Deny Production and unregistered resource targets. A future Production environment requires separate explicit Founder authorization and a distinct governance process; existing Test decisions do not transfer.

Assignment approval is not an execution grant. Before dispatch and consequential effects, verify the current independent authorization decision, exact assignment revision, agent identity, capability/action, registered Test resource, budget and active scoped grant; separately verify worker lease/fencing and provider access. An independently governed issuer may renew a grant automatically only within a current explicitly renewable decision, unchanged scope and hard decision expiry. Never reactivate a revoked grant, widen scope, increase spend, extend the decision, or permit agents to issue their own grants. Pause, revocation, stale lease, expiry, and unresolved effects deny further execution pending reconciliation; terminal work releases its authority. Delegated agents require distinct valid grants. Test release remains a separate decision bound to its artifact and target. Preserve durable authority and renewal evidence; negative tests must demonstrate the boundary at its real enforcement point. See #648 and the Development Environment Contract. Do not describe a procedural rule or proposed grant as live runtime enforcement.

## No-placeholder policy

Every deliverable must be complete, executable, and grounded in verified project data.

Agents must not introduce fabricated identifiers, guessed configuration values, stubbed logic, pseudocode, incomplete migrations, dummy endpoints, or unresolved marker tokens into deliverable artifacts.

When required information is unavailable, the agent must stop the affected operation and record an explicit blocker. The blocker must identify the missing input, explain why it is required, identify the responsible resolver, and preserve supporting evidence. An agent must never convert missing information into an invented value.

The following are permitted when used deliberately:

- Named environment-variable references for secrets and deployment-specific configuration.
- Synthetic data confined to clearly identified test fixtures.
- Values generated at runtime by documented application or database behavior.

## Database changes

- Use PostgreSQL 17 compatible syntax.
- Use `CREATE IF NOT EXISTS` where PostgreSQL supports it.
- Keep migrations idempotent and transactional.
- Validate migrations on an isolated Supabase/Postgres test environment before production consideration.
- Use direct, non-pooled connections for migration execution.
- Include a verification script for every migration.
- Do not apply production changes without explicit human authorization at authority level C4.

## Evidence requirements

An agent may report success only when it can cite the executed validation, schema comparison, test result, or deployment record that establishes success. Unsupported confidence is not evidence.

## Credit-first benefit gate (GOV-DEV-016)

Before selecting a paid service or provider route, check whether the current subscription or service provides applicable included usage or benefit credits. Verify the issued grant, receiving organization and project, remaining balance, expiry, terms, and purchased-credit/recharge spillover from authoritative account evidence. Prefer a verified eligible credit-funded route over additional cash spending when it meets the same capability, quality, latency, privacy, security, and authority requirements. Adequate deterministic/local work still takes precedence. Never treat an advertised offer as an activated balance or unknown as zero.

Use existing FinOps and Compute Router gates. If credits are unverified, insufficient, inapplicable, or unsafe to bound, block the affected paid route or obtain the existing explicit financial authority for a documented alternative. Require a verified stop before purchased credits or cash are used without authorization. This repository instruction is procedural for agents; automatic runtime enforcement exists only at call sites wired to the verified pre-dispatch gate. The full standing rule is in `docs/governance/COMIND-DEVELOPMENT-ENVIRONMENT-CONTRACT.md`.

## Continuous Excellence and recovery interrupts

The canonical operating contract is `docs/governance/continuous-excellence-contract.md` and the architecture is `docs/architecture/continuous-excellence.md`.

Treat `Reasoning Failed`, `Stopped thinking`, `Lost context`, `Lost conversation content`, `Recover`, `Resume from checkpoint`, and semantically equivalent statements as recovery interrupts when context indicates interrupted work.

On a recovery interrupt:

- do not invent missing state;
- identify the active objective and authoritative systems;
- retrieve the most recent durable RunBook and Continuity Capsule state that is available;
- reconcile that state against current authoritative external systems when applicable;
- distinguish verified, mixed, and uncertain facts;
- identify the smallest safe continuation point;
- resume automatically when existing authority permits;
- preserve the recovery event and material continuity changes as evidence;
- determine whether the failure warrants a systemic improvement, regression test, eval, control, or documentation change.

The user must not be required to manually reconstruct information that is recoverable from authoritative systems.

## Expired approval and consent prompts

An expired UI prompt is an execution interruption, not evidence that standing L4A authority was withdrawn or that an external action failed. For every consequential provider action, preserve a stable operation ID, scope, authority reference, expected effect, idempotency or reconciliation key, and readback method before dispatch. On interruption, read the provider's durable state before retrying. Never replay an uncertain write blindly. If confirmed unapplied and the action remains authorized, use a bounded duplicate-safe retry through a governed surface. If the platform itself requires a new human confirmation, leave only that affected action blocked, record the exact prompt and expiry when observable, and continue independent authorized work. Never convert broad permission settings into a workaround for a mandatory platform gate. Report the smallest remaining human action only after the governed route has been exhausted.

Before calling a live integration automated, consult the AED-APP-002 route registry and prove its own unattended trigger, controlled interruption, durable recovery, independent consumer receipt and stop control. A passing unit test, deployment, or one-shot recovery scenario does not establish always-on automation. Add newly discovered live routes with explicit unproven status until accepted; preserve owner-lane boundaries and evidence links.

Before consequential work, perform a proportionate Missingness Scan for material dependencies, assumptions, adjacent effects, rollback, recovery, security, data integrity, usability, observability, testing, cost, authority, documentation, reversibility, reusable capabilities, costly-to-reverse decisions, and inexpensive opportunities worth preserving. Surface only findings that can materially change the decision or outcome.

Do not treat cessation of activity as completion. Substantial work requires explicit completion criteria, an appropriate verification method, and inspectable evidence.

Repeated corrections, recovery requests, unnecessary manual steps, recurring failures, and preventable interruptions are operational evidence. When material, route them through the Continuous Excellence signal and improvement model rather than relying on conversational recollection alone.

## GOV-001 provisional tiered governance policy (effective for new development)

These are CoMind engineering classifications, not ISO certification levels or a substitute for existing C0-C4 authority. Assign a tier before implementing any new capability and record the rationale in the issue and pull request:

- **T0 Informational:** read-only, non-sensitive operations without external side effects. Require provenance, input trust boundaries, and appropriate tests.
- **T1 Reversible development:** bounded changes in isolated development with verified rollback. Require explicit scope, reviewable diff, tests, and recovery evidence.
- **T2 Consequential writes:** external changes, financial expenditure, user-impacting mutations, or cross-agent state changes. Require documented authority, scoped least privilege, blast-radius analysis, idempotency, coordination where dependencies exist, audit evidence, and rollback or compensation plan. Existing C-level limits remain in force.
- **T3 Critical or regulated:** production destructive actions, regulated data processing, changes to security controls, broad delegated authority, or irreversible effects. Require explicit human approval and independent verification. Do not assume any runtime path currently supports T3.

Apply the highest applicable tier, not the lowest convenient tier. A high-risk read can be T2 or T3 when confidentiality or legal impact warrants it. If classification is unclear, block the affected action pending review. Tiers describe requirements; they are **not** proof of technical enforcement. A policy document must never be represented as a deployed authorization gate.

Every new PR must record: tier and justification; relevant standards/control IDs; affected resources and agent identities; authorization boundary; inter-agent dependencies; failure and recovery modes; tests and evidence; any exception with human owner and expiry; and expected latency/cost overhead. Changes to existing capabilities should follow these rules whenever they are modified. Never bypass existing stronger controls.

## ISO management system and standards traceability

ISO/IEC 42001 is the proposed AI management-system backbone, supported by ISO/IEC 23894, NIST AI RMF, OWASP agentic security guidance, NIST SP 800-53 and MITRE ATLAS where applicable. Treat standard editions, applicability and license restrictions as explicit registry fields. ISO/IEC 42001 certification applies to a defined organizational management-system scope and requires independent assessment; do not claim certification, conformity, or comprehensive coverage without evidence.

For each applicable control preserve the chain: source/edition -> requirement -> CoMind control -> owner -> implementation -> test -> evidence -> gap/exception. ISO, the proposed Compliance and Standards Officer VE, starts read-only in shadow mode. It may flag gaps and propose remediation, but cannot approve its own exceptions, alter its own permissions, or independently certify CoMind. Human accountability and independent audit are mandatory for applicable decisions.

## Agent naming and continuity

Preserve established CoMind agent names and their canonical identifiers. Do not introduce a naming migration or change role codes, display names, aliases, routing contracts, database keys, or historical provenance as part of GOV-001. Provide a role directory for discoverability instead. Any future renaming requires a separate explicit decision and migration review.

## No silent delegated work

Long-running delegated operations must have a durable owner, status, terminal condition, recovery or escalation path, and an appropriate completion notification. Any temporary monitor must be retired after its terminal condition is verified. Do not claim a monitor exists unless its configuration has been verified.

## GOV-DEV-017 prerequisite readiness

Apply [GOV-DEV-017](docs/governance/GOV-DEV-017-PREREQUISITE-READINESS.md) in every CoMind Development/Test lane. Verify every prerequisite before any dependent action. At discovery, reuse or immediately prepare authorized objects once their own prerequisites pass. Parallelize independent work safely. Verify actual use, record evidence, invalidate stale proof and hold only the affected steps. Preserve all existing authority boundaries.
