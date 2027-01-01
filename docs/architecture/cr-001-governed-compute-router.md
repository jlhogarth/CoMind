# CR-001 Governed Compute Substrate Router

Status: Development implementation
Production activation: false
Issue: #516

## Purpose

CR-001 operationalizes the existing FinOps Resource Governor rule: use the least expensive capability that reliably satisfies required quality, security, authority, and latency.

The router does not replace the Cognitive Router, provider registry, rate cards, budget authority, or governance. It adds a deterministic substrate-selection layer before model/provider selection.

## Initial routes

- `LOCAL`: deterministic code, cache, local model, or owned compute.
- `API_BATCH`: asynchronous bulk provider execution where the completion window is acceptable.
- `API_REALTIME`: synchronous provider execution when hosted reasoning is required but browser interaction is not.
- `CHAT_WORK`: ChatGPT Work when browser/computer interaction, authenticated UI operation, or active human participation is materially required.

## Governing principle

A more capable route is not automatically a better route. A route is eligible only when it satisfies capability, quality, latency, data sensitivity, authority, and economic-evidence requirements.

Prefer sufficient local execution, then verified text-only Instant when suitable. Rank other eligible routes by marginal cash. Equal-cost ties prefer batch, real-time API, then shared work.

Under GOV-DEV-016, API routes now require an explicitly sourced, scoped benefit observation no older than one hour relative to the decision. An actually available grant must cover the entire estimated request, remain unexpired, and have a verified block on paid fallback. If the benefit is documented exhausted or inapplicable, an explicit separate cash authorization is required. Unknown, stale, wrong-scope, partial, or expired benefit evidence blocks API routing. Verified covered credits give a zero *estimated marginal cash* ranking for that request, while gross provider usage, grant consumption and actual out-of-pocket charges remain separate. Local still wins a zero-cost tie. This is a deterministic routing check, not a provider-level hard spending stop or a substitute for atomic FinOps reservation and balance recheck immediately before dispatch.

## Failure avoidance

CR-001 is deliberately a pure deterministic function. It performs no provider calls, browser operations, database writes, or paid execution.

Metered routes require:

1. a normalized USD estimate supplied by the existing FinOps layer;
2. fresh cost evidence;
3. sufficient capability and quality;
4. permitted data sensitivity;
5. compatible latency.

If none qualify, routing fails closed with `NO_GOVERNED_ROUTE_AVAILABLE`.

Critical work or any request explicitly marked as requiring human approval fails closed with `HUMAN_APPROVAL_REQUIRED` until approval is present.

## Batch policy

`API_BATCH` is eligible only when the task is bulk-suitable, deferred execution is allowed, and the maximum latency budget is at least 86,400 seconds. The router does not hard-code provider token prices or discount percentages. Rate-card logic remains external and time-versioned.

## ChatGPT Work policy

`CHAT_WORK` is eligible in CR-001 only when one or more of these are required:

- browser operation;
- authenticated UI operation;
- active human interaction;
- an explicitly bounded Codex, reasoning, Voice, image or verified Instant task.

This prevents Work credits from becoming a general-purpose compute substitute for API or local execution.

## Shared capacity and private FinOps evidence (#578)

Build from server with `npm run build`. Run the read-only `server/scripts/compute-capacity.sql` against CoMind Test with an authorized private reader. Keep the returned report JSON outside Git and public artifacts. Load it at Operator Console → Compute capacity. For offline use run `node test/capacity-export.mjs` from apps/operator-console with private input and output paths outside the checkout. No private data is built into the deployed route.

Use `npm run --silent compute:preflight` from server with JSON on stdin containing `request` (ComputeRoutingRequest) and `report` (the private export). The CLI sets the decision time, ignores request-supplied meter data, and holds unverified credit routes. Exit 0 indicates a recommendation, 2 a hold, 1 invalid input. Execution still requires the existing provider-specific gate and atomic reservation. Interactive planning assumes a verified spillover stop only for simulation. Never treat a scenario as authorization.

The existing private Test journal holds scoped usage observations tagged finops-capacity and v1. Each source observation has a stable ID and UTC time. Preserve prior rows. Take the refresh from the rendered provider meter. On redemption, plan change or a reset, invalidate the old reading and start a new window only after provider readback. Manual redemption requires a nonexpired saved reset and below 80% remaining, or below 100% during the final 48 hours. Assistant redemption additionally uses its own enabled setting and a 10% or lower balance. Recommendations never purchase or redeem resets.

Shared capacity readings expire after one hour or at refresh. Subtract outstanding reservations and the maximum workload estimate including any evidenced speed multiplier. Protect 60 points for discretionary work, 30 for routine administration, 15 for engineering and 5 for essential acceptance and recovery. Only continuity can consume the final reserve. Predicted early depletion defers administrative and discretionary activity. Forecast only from two comparable readings at least an hour apart. Accelerated work requires documented economic justification, scoped approval, both multipliers and a time improvement. A client step limit is insufficient proof of a provider billing stop.

Use four complete weekly Test reporting intervals. Compare verified delays, accepted work, administrative overhead and displaced spending with the monthly tier difference. Do not treat CI counts as subscription consumption, grant drawdown as cash spending or unknown coverage as zero. Re-evaluate before changing any tier.

## Inputs

Routing consumes:

- task classification;
- browser/authenticated UI/human-interaction requirements;
- deferred-processing permission;
- latency budget;
- bulk suitability;
- required quality score;
- risk tier;
- data sensitivity;
- user importance;
- approval state;
- per-route availability, sufficiency, quality, sensitivity ceiling, normalized cost, and cost evidence freshness.
- per-API-route grant observation, source reference, scope verification, remaining USD balance, expiration, paid fallback status, explicit additional-cash authority, and decision time.

No credential, token, cookie, MFA value, browser storage, or provider secret belongs in the routing request.

## Outputs

The router returns:

- `ROUTED` or `BLOCKED`;
- selected route, if any;
- explicit rationale;
- rejected routes and rejection reasons;
- decision confidence;
- escalation reason when blocked.

This output is intended to become durable FinOps routing evidence in a later database-bound slice.

## Next dependency-valid slices

1. Bind router inputs to existing provider/rate-card and budget-authority read models.
2. Add usage telemetry so estimated and actual route cost can be reconciled.
3. Extend the private capacity view with measured savings only when attributable evidence exists.
4. Add API Batch job submission adapter behind the existing provider-neutral execution contract.
5. Add local execution descriptors for owned server/GPU capacity.
6. Add Work-credit telemetry only when an authoritative usage source is available.

No paid provider execution or Production activation is authorized by CR-001.
