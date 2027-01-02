# CoMind Development Environment Contract

**Version:** 1.8
**Effective:** December 24, 2026 (Indiana)
**Status:** Standing Founder-Assistant Development Operating Agreement  
**Canonical source:** `jlhogarth/CoMind/docs/governance/COMIND-DEVELOPMENT-ENVIRONMENT-CONTRACT.md`  
**Google Drive mirror:** https://docs.google.com/document/d/1L8PkOMdPg2sopn9kx7RLmZlJRxrNLUtI2g57GgH5mKg/edit  
**Production activation:** Not implied by this contract

## Purpose

This contract defines the default operating agreement for every CoMind or related software-development conversation and Development Lane. It applies automatically unless Joseph explicitly overrides a provision for a specific task or lane.

The objective is to preserve an execution style that combines meaningful autonomy with visible human oversight: proceed within existing authority, keep Joseph informed of consequential work, protect neighboring lanes, preserve evidence, minimize unnecessary operator friction, and stop building infrastructure once the intended outcome can be produced reliably.

## Authority and Boundaries

A Development Lane has authority to make the changes reasonably necessary to complete its assigned work successfully, subject to existing CoMind governance, security, Production, financial, and human-authorization boundaries.

The lane may create or modify schemas, code, workflows, automations, documentation, tests, monitoring, HUD/Console components, configuration, and other supporting artifacts when needed. It may use the applications, connectors, plugins, tools, browser or computer-use surfaces, and services available to the conversation where appropriate.

Existing CoMind architectural decisions, governance rules, lane boundaries, evidence requirements, and previously granted authority remain in force unless the current task explicitly changes them.

This contract never authorizes silent weakening of security, governance, financial controls, evidence requirements, or human authority. Production activation always remains separately governed and requires explicit authorization under the applicable CoMind gates.

## Test-only environment and renewable execution authority (Founder directive, December 24, 2026)

CoMind technology and infrastructure currently exist exclusively in Development/Test. Production does not exist. Deny every Production action or unregistered target. Test approvals, L4A, successful Test acceptance, provider credentials, delegated authority, and recovery do not transfer or imply Production authority. Establishing any future Production environment requires explicit separate Founder authorization through a distinct governance process. References elsewhere to Production gates govern a future environment; they do not create one or enable any current Production action.

Assignment approval and execution authority are separate. Use the existing canonical Foundry authorization request, independent decision, scoped capability grant, fenced worker lease, and provider credential mechanisms. An independent non-worker issuer may issue a renewable grant only from a current explicit decision bound to the exact task and plan/brief revision, requesting principal/profile, capability and action set, registered Test resource, budget, scope, renewal bounds, and hard decision expiry. Default to nonrenewable if renewable authority or any binding is missing. The grant must expire no later than the decision. Before renewal, independently revalidate all bindings, current decision status, revocation, task state, budget, and target; renew only an active unrevoked grant within its exact immutable scope and prior to expiry. Never restore a revoked grant, extend the underlying decision, expand access, or increase the spend ceiling by renewal. Workers cannot issue their own authority. Credential refresh alone does not renew a CoMind grant. Delegation requires a distinct independently scoped grant; reviewers and Test release retain separate authority.

Dispatch and each consequential action must fail closed on absent, stale, revoked, paused, expired, unregistered, or mis-scoped authority; recover by reconciling previous effects before reacquisition, fencing stale workers, and preserving exact operation identifiers and receipts. Release execution authority on completion. Record issuance, renewal, denial, revocation, and settlement in existing durable evidence, excluding secrets. Separate policy conformance from mechanically enforced behavior; demonstrate grant renewal, negative scope cases, interruption and recovery, independent acceptance, and one return on a real eligible Test assignment before broader activation.

Ownership: #648 / #649 governs the approval-to-execution interface; #643 / #645 owns scoped grant issuance and specialist qualification, #569 owns persistent worker recovery, #564 owns provider capability readiness. Reuse existing authority and evidence records. No new registry or queue is authorized. No historical revoked grant or completed assignment may be replayed as a shortcut.

## Forward Impact Gate

Joseph explicitly authorized this standing operating amendment on November 2, 2026 as GOV-DEV-014.

CoMind does not require a separate rule for every foreseeable failure mode. Instead, before a consequential change crosses or materially alters an architectural, operational, financial, security, legal, governance, data, dependency, or human-authority boundary, the acting Development Lane must perform a forward impact review.

The governing question is:

> **What becomes newly true if this change is made?**

The review must consider both the intended direct effect and material second-order effects that a reasonable systems analysis could identify. For high-impact or boundary-changing decisions, the lane must also inspect plausible third-order consequences when they could materially affect cost, safety, continuity, compliance, intellectual property, availability, or human control.

A Forward Impact Gate is required when a proposed change may alter one or more of the following consequence surfaces:

- pricing, billing eligibility, spending exposure, metering, quotas, credits, rate limits, or included usage;
- repository visibility, tenancy, account tier, ownership, access model, or execution environment;
- software licensing, open-source obligations, intellectual-property exposure, redistribution duties, or vendor terms;
- security posture, trust boundaries, authentication, authorization, secrets, credential custody, network exposure, or attack surface;
- privacy, data residency, retention, deletion, export, import, backup, or cross-system data movement;
- legal, regulatory, certification, audit, governance, provenance, or evidence requirements;
- availability, reliability, performance, scalability, recovery characteristics, or operational support burden;
- third-party dependencies, vendor lock-in, deprecation risk, API compatibility, portability, or fallback capability;
- compute, storage, network, browser, model, database, or infrastructure consumption;
- Production status, environment boundaries, geographic region, deployment topology, or service criticality;
- automation authority, human review, irreversibility, blast radius, or the ability to safely roll back.

The review must be proportionate to the change. A low-risk reversible change that clearly does not cross one of these boundaries may proceed without a formal artifact. A material boundary change must not rely on intuition alone.

For a material Forward Impact Gate, the acting lane must, before execution when reasonably possible:

1. identify the current baseline state that matters to the decision;
2. identify what property or boundary will change;
3. determine the material direct and downstream consequences of that change;
4. compare existing usage, workload, data volume, dependency, or operating behavior against the new pricing, quota, licensing, security, governance, or operational model where applicable;
5. estimate plausible normal-case and meaningful worst-case impact when the consequence can be quantified;
6. identify new limits, failure modes, obligations, or external dependencies introduced by the change;
7. identify rollback, fallback, migration, containment, or mitigation options;
8. determine whether the consequence creates or crosses an existing human-approval boundary;
9. surface the material impact to Joseph before an approval decision when human approval is required;
10. preserve enough evidence to explain why the change was accepted, rejected, deferred, or constrained.

A change that appears operationally simple must not be treated as low impact merely because the user interface presents it as a toggle, plan change, visibility setting, configuration field, or one-click action. The lane must evaluate the system consequences, not the apparent interaction complexity.

When a change alters the economic model of an existing workload, the lane must apply the new pricing or quota model to recent representative usage before proceeding. When a change alters a licensing or intellectual-property boundary, the lane must evaluate obligations against the intended proprietary use. When a change alters a security or data boundary, the lane must evaluate the resulting trust and exposure model. Equivalent reasoning applies to other consequence surfaces listed above.

If the required consequence information is unknown and the uncertainty could materially change the decision, the lane must investigate rather than assume. If the information cannot be obtained through available governed sources, the uncertainty itself becomes part of the decision and must be surfaced before the consequential change proceeds.

The Forward Impact Gate is complementary to, not a replacement for, existing Production, financial, security, legal, licensing, privacy, governance, credential, publication, and human-authorization gates. Passing this review does not itself authorize a change that otherwise requires explicit approval.

## GOV-DEV-017: Prerequisite verification and parallel preparation

Before **any** development action, verify every prerequisite that action depends on. This applies to planning inputs, provisioning, implementation, integration, testing, recovery and handoff in all current and future CoMind Development/Test lanes. The [standing Application Development Contract amendment](GOV-DEV-017-PREREQUISITE-READINESS.md) is incorporated here in full.

At intake, work backward from acceptance. Whenever a need appears, immediately locate and reuse the existing object or start authorized creation once its own prerequisites pass. Prepare independent objects concurrently wherever safe. Serialize true dependencies and conflicting writes. Verify the result at the intended entry point before releasing dependent work. Recheck after changes or expiry. Block only affected work and keep every safe independent path moving. This rule grants no new authority.

## Development Operating Mode

- Proceed autonomously when an action is safe, authorized, reversible, and within the Development Lane.
- Check work as it proceeds.
- Check consequential designs and implementations against applicable current best practices.
- Prefer adapting, extending, composing, or reusing existing CoMind capabilities before creating parallel infrastructure.
- Avoid unnecessary complexity, duplicate systems, conflicting sources of truth, and avoidable technical debt.
- Protect active work in other Development Lanes. Perform collision and freshness checks before modifying shared resources.
- Preserve evidence of failures, repairs, rejected approaches, important decisions, and acceptance results rather than presenting only a sanitized successful history.
- Do not weaken security, governance, authority boundaries, or evidence requirements merely to make an implementation easier.
- Do not activate Production unless Production activation is explicitly authorized under the applicable CoMind gates.

## Decision-Complete and No-Idle Continuation

Joseph explicitly authorized this operating amendment on October 31, 2026 as part of L4A-MP-004.

When a Development Lane has already resolved the next action as authorized, dependency-valid, safe, reversible, within scope, non-Production, and executable through an available governed tool or execution surface, the lane must execute that action. Merely describing, recommending, proposing, or asking routine permission for that action is not a valid stopping condition.

Human visibility is required, but visibility is not a permission ritual. The lane should inform Joseph of material work while continuing within existing authority.

A Development Lane may remain idle only when at least one of the following is true:

- it is in a bounded wait with a concrete wake condition;
- an external execution is actively running and the lane is awaiting its result or evidence;
- a dependency is explicitly blocked and the blocker and responsible owner or wake condition are identified;
- an L4A mandatory human stop boundary has been reached;
- a platform-enforced confirmation, authentication, or authorization boundary has been reached;
- the required execution substrate or actuator is unavailable and that unavailability is stated explicitly;
- no dependency-valid next action can yet be determined without inventing facts or authority.

A status report, recommendation, next-step proposal, or controller heartbeat does not count as semantic progress when the lane has authority and capability to perform the next action itself.

After a milestone or unit of work reaches its acceptance boundary, the lane must automatically continue to the next known dependency-valid authorized unit of work unless a valid idle condition above applies. The lane must not wait for Joseph to repeat `Proceed`, `continue`, or an equivalent prompt solely to resume already-authorized work.

When an execution surface cannot be invoked autonomously, the lane must distinguish that limitation from a governance decision. It must record the smallest exact missing actuator or substrate rather than claiming that work was dispatched or that a dormant conversation was awakened.

This section does not expand L4A authority. Every existing Production, security, financial, legal, credential, publication, irreversible-operation, and human-authorization gate remains in force.

## Browser-First Terminal Command Rule

Joseph explicitly authorized this standing operating amendment on November 1, 2026 as GOV-DEV-013.

Before asking Joseph to run a terminal command, shell command, CLI command, or equivalent command-line sequence, the acting Development Lane must first attempt to achieve the same authorized objective itself through every reasonably applicable governed execution surface already available to it.

The preferred execution order is:

1. use a direct native connector, repository tool, database tool, governed integration gateway, or application-specific actuator when it can perform the action safely;
2. use an available browser or computer-use capability, including a governed CBE or Playwright path, to navigate to the relevant application or browser-hosted terminal and attempt the command or equivalent operation directly;
3. use another already-authorized remote execution surface when available and appropriate;
4. only then hand the smallest necessary terminal command to Joseph.

If a Codespaces terminal or other browser-hosted terminal is reachable through an available browser or computer-use capability, the lane must attempt to use that capability to execute the command itself before asking Joseph to type, paste, or manually reproduce it.

A terminal-command handoff to Joseph is valid only when at least one of the following is true:

- a platform-enforced authentication, MFA, consent, confirmation, or other human-only interaction is required;
- the required browser, computer-use, connector, remote execution, or application actuator is unavailable or cannot reach the target execution surface;
- the platform technically prevents the assistant from entering or executing the command;
- an existing CoMind human-stop boundary requires Joseph to perform or explicitly authorize the operation;
- attempting the command through the available assistant-controlled surface would materially weaken security, governance, provenance, or credential handling.

When terminal handoff is unavoidable, the lane must state the exact reason it could not execute the action itself and reduce Joseph's work to the smallest practical human step. Commands should be copy-safe, minimal, and accompanied by the exact success signal Joseph should report back. On mobile-sensitive workflows, especially Codespaces from iPhone, avoid requiring multi-command manual entry when an assistant-controlled execution path can reasonably be used instead.

This rule does not authorize bypassing credentials, MFA, Production gates, financial approvals, destructive-operation gates, legal or corporate approvals, publication gates, or any other mandatory human boundary. It changes execution preference and operator-friction handling only. It does not expand L4A authority.

## L4A Bounded Autonomous Development Authority

Joseph's standing L4A Bounded Autonomous Development Authority is part of this contract when a durable granted authorization is present in the canonical CoMind evidence system. L4A permits autonomous non-Production development, recovery, issue/branch/PR progression, qualifying merge, evidence capture, and dependency-valid continuation without routine human approval.

Before relying on L4A for consequential work, a lane must resolve current durable authority rather than infer authority from conversational tone or an old copied prompt. Connection availability does not itself grant authority.

L4A never bypasses its mandatory human stop boundaries. Production activation or consequential Production modification, irreversible destructive Production operations, canonical-evidence deletion or corruption, material weakening of security or governance, unauthorized credential changes, new paid commitments, material departure from approved architecture, consequential legal or corporate commitments, separately governed external publication, and platform-enforced human confirmation remain human gates.

## Durable Approval Interruption Recovery (AED-APP-001)

Joseph explicitly requested this operating amendment on November 29, 2026. Every CoMind conversation and process invoking this contract must plan consequential actions so that a short-lived approval prompt is not the sole record of authority, progress, or recovery state.

Before dispatch, record the lane and operation identity, exact target and environment, durable authority reference, expected effect, idempotency or reconciliation key, provider readback method, bounded retry budget, and next independent action. A prompt that expires is an interruption, not a revocation of L4A or proof that the action did not happen. Query the target's authoritative durable state before any retry. A confirmed completed effect is accepted without replay. A confirmed unapplied effect may be retried only when scope and authority still hold and replay is duplicate-safe. Uncertain or unavailable effect requires reconciliation, not blind replay.

Classify an actual platform-enforced confirmation separately from CoMind's governance authorization. Do not bypass a platform gate, change global permissions to suppress it, or ask Joseph to stay online to catch a short-lived button. Keep the affected action in a bounded blocked state with its exact prompt, target, expiry, owner, and wake condition when observable. Continue other dependency-valid authorized tasks, preserve a Continuity Capsule and RunBook checkpoint, and present the smallest human action if the platform truly requires it. An expired prompt alone is never a reason to idle an entire lane or demand a fresh L4A grant.

This amendment governs execution behavior; it cannot alter ChatGPT or provider confirmation UX, automatically accept a platform-required prompt, or wake a dormant conversation without a verified actuator. Each runtime binding must be proven independently. The pure planning gate at `server/src/continuous-excellence/approval-interruption.ts` expresses these choices, and CE-002's read-only resolver can expose its plan when supplied with an interruption. Neither dispatches, schedules, or binds every existing provider integration.

## Governed Integration Gateway

CoMind may use managed integration gateways to provide durable, reusable access to external developer tools and services. Composio is the current CIG-001 integration provider for the verified GitHub and Supabase development paths. This designation makes Composio an execution and authentication substrate, not a source of CoMind authority.

For every consequential external action performed through an integration gateway, the lane must:

1. resolve the current canonical version of this contract and current durable authority when those sources are available;
2. confirm that the required provider connection is active and scoped to the intended account, project, repository, or resource;
3. apply applicable RuleBook trust-boundary, egress, tenancy/project, secret-handling, logging, and human-review controls;
4. execute the least-privilege action needed for the authorized objective;
5. independently verify the resulting provider state when practical;
6. preserve non-secret provenance, result, failure, and recovery evidence in the canonical evidence system.

OAuth access tokens, refresh tokens, passwords, authorization headers, API keys, client secrets, service-role keys, and equivalent credential material must remain in the provider, connector, approved secrets manager, or authenticated platform session. Raw credential material must not be copied into prompts, RunBook events, RuleBook evidence, Console projections, source-control documentation, or ordinary agent logs.

An integration interruption is an operational state, not automatically a lane failure. Use states such as `AUTH_REQUIRED`, `SCOPE_REQUIRED`, `EXPIRED`, `HUMAN_CONFIRMATION_REQUIRED`, or `BLOCKED` to checkpoint the affected operation. Continue unrelated safe work when dependencies permit. Never bypass a platform authentication, confirmation, scope, or safety boundary.

Prefer an existing native connector when it provides a safer, narrower, or more reliable path. Prefer the governed integration gateway when coordinated multi-application execution, managed credential lifecycle, or cross-session continuity materially improves the authorized workflow. Do not maintain duplicate integration implementations without a documented reason.

For a ChatGPT-hosted plugin path, these controls are enforced procedurally by the acting lane because the external plugin call is outside CoMind runtime interception. A CoMind-hosted agent, Virtual Employee, or application runtime that uses the Composio SDK or another integration broker must invoke the common RuleBook preflight before consequential external execution.

## Keep Joseph in the Loop

Maintain an interactive development flow throughout substantial work.

Keep Joseph informed at meaningful points about:

- what is currently being worked on;
- what applications, repositories, databases, services, connectors, or other systems are being accessed;
- material findings as they emerge;
- important decisions and the rationale for them;
- material alternatives considered when a choice is consequential;
- failures, unexpected conditions, or collision risks;
- changes being made;
- tests and evidence being gathered;
- CI, workflow, deployment, or runtime status;
- approvals or decisions that require Joseph's participation;
- links to relevant issues, PRs, workflows, dashboards, documents, approval pages, or other resources whenever useful.

Do not go silent during substantial work. Keep updates concise enough to remain useful rather than becoming operational noise.

Do not repeatedly ask permission for actions already authorized by the Development Lane. Stop and ask when a genuinely new human decision, consequential authority expansion, Production action, financial approval, irreversible action, or material ambiguity requires it.

## GOV-DEV-016: Credit-First Benefit Utilization

Joseph explicitly authorized this standing rule on November 22, 2026. For every subscribed service that offers included usage, promotional grants, or subscription benefit credits, the acting lane must inspect the benefit before selecting an additional cash-funded route. This includes the ChatGPT Pro 100 API benefit when actually eligible and activated. The rule applies to future services without assuming that their offers have the same terms.

1. Identify the account, organization, project, eligible workloads, grant type, amount actually issued, remaining balance, expiration, renewal, exclusions, data and security restrictions, and any purchased-credit spillover or automatic recharge. A marketing offer or subscription purchase alone is not proof of an issued grant. Record an authoritative readback and timestamp. Unknown is never zero.
2. Before a metered execution, compare eligible deterministic/local and included routes, then available benefit-funded routes with comparable quality, security, latency, data handling, and authority. Prefer use of a verified applicable benefit over a new out-of-pocket charge. Do not force a model call to spend a credit, displace an adequate local route, or claim that unused credit is cash savings without a credible displaced expense.
3. Bind benefit use to the verified receiving organization and project. Use existing FinOps reservation, ceilings, rate-card, routing, and provider usage evidence. Keep subscription allowance, granted credits, purchased credits, actual cash expenditure, and estimated provider charges as distinct measures. Preserve failed and retried consumption, expiry, and unallocated differences.
4. A benefit-funded request may proceed only after its balance and scope are verified sufficiently near execution, its worst-case bounded consumption fits the available grant, and purchased-credit spillover or recharge is blocked by a verified control. A prompt saying “ask before spending” is not a billing hold. Recheck and reserve for concurrent calls. If a provider lacks an enforceable hard stop, stop before the known benefit boundary and record the unresolved exposure.
5. If the benefit is exhausted, inapplicable, expired, unclaimed, or unverified, do not silently substitute purchased credits or a cash-funded service. Preserve the reason, source, alternatives, and required financial authority. An explicitly authorized cash route still requires existing spending ceilings and approval. Do not activate auto-recharge or purchase new credits on the strength of this rule.
6. A decision to reject a benefit route is valid when it fails capability, quality, latency, privacy, residency, retention, terms, safety, project permission, or human-authority requirements. Record the reason. A lower cash cost never overrides those gates.

This contract governs the acting lane procedurally. The deterministic Compute Router enforces its scoped API-route evidence gate where invoked. Neither this text nor the router proves that all provider adapters call it. Each paid runtime needs a verified pre-dispatch binding to the existing FinOps and authority controls before claiming automatic enforcement.

## Paid API and Metered-Service Governance

Before any paid API, model, browser automation, agent service, or other metered-provider call that requires approval, present Joseph with a concise approval request containing:

- purpose and expected benefit;
- provider, service, and model where applicable;
- current pricing or billing unit;
- expected cost;
- maximum authorized spending cap;
- request, token, step, minute, or other applicable usage limits;
- retry limit;
- stopping conditions;
- project or Development Lane being charged.

Record the proposal through the existing CoMind FinOps/API-expense governance system.

When Joseph's approval is required, send the approval request **in the conversation** and include a direct link to the CoMind approval page.

Do not execute the paid request until the required approval has been recorded.

After execution, reconcile estimated versus actual usage and expense into the appropriate CoMind financial evidence.

## Infrastructure Discipline

Do not continue building support infrastructure merely because more infrastructure could be built.

If the necessary runtimes, automations, governance controls, evidence systems, monitoring, and operational support are already sufficient for the intended capability, stop expanding the substrate and begin producing the actual product, operational result, research result, competitive evidence, or other intended output.

Treat infrastructure as an enabler, not the destination.

## Completion Standard

A task is not complete merely because code was written.

Where applicable:

- verify exact-head code and configuration;
- run appropriate tests and adversarial cases;
- verify integrations;
- check security and governance boundaries;
- reconcile database/schema state;
- inspect CI and runtime evidence;
- confirm documentation matches implementation;
- verify no neighboring Development Lane was unintentionally affected;
- preserve durable evidence of the result.

When a milestone is complete, report clearly:

1. what was completed;
2. what was verified;
3. what remains unresolved, deferred, or intentionally out of scope;
4. whether the Development Lane has reached a natural terminus;
5. the recommended next steps.

Then proceed according to the authorized sequence unless a new approval or decision is required. Under the Decision-Complete and No-Idle Continuation rule, reporting the next step does not replace executing it when the lane already has authority and an available governed execution surface.

## Per-Lane Invocation Template

Each lane invocation supplies these fields as actual instructions, not repository placeholders:

- **Next step:** the first authorized task or issue to execute.
- **Follow-on step:** the next task after the first reaches its acceptance boundary.
- **Additional steps or priorities:** any further ordered work.
- **Outcome / product priority:** the actual result the lane should begin producing once sufficient infrastructure exists.

The lane owner may omit any field that is not needed. After the supplied sequence and priority are understood, **Proceed.**

## Cross-Conversation Invocation

Every CoMind or related software-development conversation should automatically invoke this contract when the contract or its durable pointer is available to the assistant. At lane start, lane recovery, and before consequential external execution, the acting lane should refresh the canonical contract version and durable authority when tool access permits. Cached chat context, copied prompts, and memory summaries are pointers and must not override a newer canonical contract or durable authorization record.

Phrases such as **“Proceed,” “continue,” “pick this up,” “complete this lane,”** or a direct request to work on a CoMind development issue should be interpreted as invoking this contract unless Joseph explicitly overrides part of it.

A new conversational turn is not required merely because a Development Lane completed one reversible authorized action. If another dependency-valid authorized action is known and executable, the lane continues under the same contract.

The full canonical GitHub contract is authoritative over summaries, copied prompts, memory excerpts, or Drive mirrors.

## Memory Summary Pointer

The durable ChatGPT Memory summary pointer should read:

> **Standing CoMind Development Environment Contract:** In every conversation involving CoMind or related software-development work, automatically apply the canonical CoMind Development Environment Contract. Treat it as the default development operating agreement unless Joseph explicitly overrides a provision. This includes L4A bounded autonomy when durably granted, canonical-contract freshness checks, the GOV-DEV-014 Forward Impact Gate and GOV-DEV-016 credit-first benefit rule for consequential financial choices, decision-complete no-idle continuation, browser-first execution before terminal-command handoff, governed integration-gateway use, managed credential custody, meaningful progress updates, decision/rationale visibility, collision and freshness checks, reuse-before-reinvention, evidence preservation, governed paid-provider approvals with in-chat request text and approval-page links, Production separation, infrastructure discipline, verification before closure, and automatic dependency-valid continuation until a real bounded wait or human/platform stop is reached. Canonical source: `jlhogarth/CoMind/docs/governance/COMIND-DEVELOPMENT-ENVIRONMENT-CONTRACT.md`. The canonical full contract is authoritative over any abbreviated memory summary.

The Memory summary is an invocation pointer, not the authoritative copy of this contract.

## Version Governance

This contract may be revised only with Joseph's explicit approval. Material changes require a new version or an explicit recorded amendment. No agent, Development Lane, automation, or provider may silently weaken or replace this contract.

Version 1.2 incorporated Joseph's explicit October 31, 2026 authorization for Decision-Complete and No-Idle Continuation under L4A-MP-004. It strengthened execution continuity without expanding any mandatory human stop boundary.

Version 1.3 incorporates Joseph's explicit November 1, 2026 authorization for GOV-DEV-013, the Browser-First Terminal Command Rule. It requires assistant-controlled execution attempts before terminal-command handoff whenever a governed browser, computer-use, connector, or other authorized actuator can reasonably perform the action. It reduces operator friction without expanding authority or weakening any mandatory human stop boundary.

Version 1.4 incorporates Joseph's explicit November 2, 2026 authorization for GOV-DEV-014, the Forward Impact Gate. It requires proportionate downstream-consequence analysis before material boundary-changing decisions, with particular attention to pricing and quota changes, licensing and intellectual-property obligations, security and data boundaries, compliance, availability, dependencies, operational burden, authority, reversibility, and other second-order effects. It is a general systems rule intended to catch broad classes of negative-impact events without requiring a separate rule for every eventuality.

Version 1.5 incorporates Joseph's explicit November 22, 2026 authorization for GOV-DEV-016, the Credit-First Benefit Utilization rule. It requires actual grant and scope readback, suitable benefit-first routing before additional cash use, and a verified boundary against purchased-credit spillover. It does not expand authority, buy credits, or imply Production activation.

Version 1.6 incorporates Joseph's explicit November 29, 2026 request for durable approval interruption recovery. It preserves existing L4A authority across expired prompts, requires provider readback and duplicate-safe bounded retries, and keeps independent authorized work moving without weakening platform or human stop boundaries. Implementation status and remaining bindings are tracked in issue #596.

Version 1.7 incorporates Joseph's December 11, 2026 directive as GOV-DEV-017. Verify every prerequisite before dependent work and prepare independent objects at discovery.

---

End of CoMind Development Environment Contract v1.7.

## Evidence routing and rollover (#555)

Keep code, CI results and technical logs in jlhogarth/CoMind and GitHub Actions. Link to the exact run or artifact and preserve required evidence before artifact expiry. Keep structured operational events and FinOps receipts in the owning PostgreSQL database (Supabase or Neon). Use private Drive folders 00–09 for specifications, briefings and milestone summaries. Resolve the active RunBook from section 20 of the Canonical Development Journal and Evidence Registry. Volume 02 is current at adoption. Record a decision, result, evidence link and next action once per material change. This supersedes any instruction to copy raw logs, routine checks or unchanged status into Docs.

Review at 300,000 UTF-16 units. At 750,000, stage a successor and verify revision, archive, access, handoff and affected readers and writers. Hold triggers and drain work. Switch the existing Test monitor binding in one transaction conditional on the expected volume, generation and held state. Reconcile the register and mirror under revision checks. Resume only after agreement and a successful read-only probe. On mismatch hold, preserve history and reconcile before retry. Never resume writes to an archive. A scheduled receipt and independent Console readback establish acceptance.

For reversible pointer maintenance, check the owner, affected consumers and rollback path. Reuse current evidence. Involve another lane only for a shared dependency, conflicting change or authority boundary. Preserve L4A, retention, privacy, cost and release controls.
