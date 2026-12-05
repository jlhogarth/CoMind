# AED-APP-002 live recovery acceptance

Owner: [issue #598](https://github.com/jlhogarth/CoMind/issues/598). Authority: L4A Development/Test. Inventory refreshed November 30, 2026.

The [registry](../evidence/aed-app-002-live-recovery-registry.json) covers 16 inspected provider/execution and isolated proof routes. Five have narrow verified scenarios; zero are accepted as fully automated. This bounded inventory is not a census of every CoMind module or connected account. Historical proof dates remain separate from inventory observations.

Before calling a route automated, require its own supported source and workload identity, unattended trigger, interrupted in-flight operation, replacement/restart from durable state, duplicate-safe effect, independent consumer receipt, stop control and retrievable evidence. Receipt labels alone do not prove provider behavior. The validator checks evidence shape; independent readback establishes the facts.

Every unaccepted route has a resolver, blocker and wake condition. This can satisfy #598's written receipt-or-precise-blocker completion criterion while runtime owner issues remain open.

| Route | Proof and state | Remaining gate |
| --- | --- | --- |
| rdep-github-crossref-supabase-pm-consumer | verified_scenario; live_test_one_shot | One-shot PR proof is not a persistent unattended research worker or complete 62-test contract acceptance |
| drive-development-runbook-append | verified_scenario; live_manual_trigger | Only the lost-ack/no-replay case was exercised; unattended scheduler and real service restart are unproved |
| railway-aed-crp-return-test | verified_scenario; live_service | API deployment remains SUCCESS, /live=200; /ready=503 usable_principal_unavailable after bounded Test credentials expired. Existing recovery scenario remains historical acceptance. No persistent dispatcher, trusted canonical CLEAR binding or autonomous credential renewal. |
| railway-aed-postgres | unproven; live_dependency | Railway reports online Postgres with volume; database crash/restart and Foundry worker replay were not tested here |
| railway-runbook-scheduler | unproven; staged_not_deployed | Railway acceptance service has staged configuration and no deployment. It is intentionally OFF; DRB now uses the merged GitHub one-shot workflow as its sole scheduler. |
| railway-cbe-execution-acceptance | unproven; staged_not_deployed | Railway CBE resource remains staged-create with no deployment. A supported authorized consumer collection/dispatch method, authenticated workload profile, exact-origin correlation and witnessed acceptance are unverified. |
| vercel-activity-hud-ger-test-preview | unproven; ready_preview_unverified | Current READY GER preview dpl_6LYfPAwofwgsuBUrBdjzweeqQte3 at 2f1b42871d99c1a3c6998482036fc0b4c7ff641d. Signed Allow/Deny history and Deny eligibility are recorded in owner evidence; unrelated-account denial, independent security acceptance and interruption/recovery remain open. |
| cloudflare-comind-approval-portal | unproven; live_service | Authenticated API inventory confirms Worker comind-approval-portal; deployment presence does not prove endpoint/session health or in-flight interruption recovery. Runtime owner confirmation is still required before mutations. |
| cloudflare-comind-console-origin-proxy | unproven; live_service | Authenticated API inventory confirms Worker comind-console-origin-proxy; deployment presence does not prove endpoint/session health or in-flight interruption recovery. Runtime owner confirmation is still required before mutations. |
| cloudflare-comind-web-001-ingestion-test | unproven; live_service | Authenticated API inventory confirms Worker comind-web-001-ingestion-test; deployment presence does not prove endpoint/session health or in-flight interruption recovery. Successful Turnstile browser submission and consumer recovery remain unproved. |
| cloudflare-comind-web-001-preview | unproven; live_service | Authenticated API inventory confirms Worker comind-web-001-preview; deployment presence does not prove endpoint/session health or in-flight interruption recovery. Successful Turnstile browser submission and consumer recovery remain unproved. |
| github-drb-004-weekly-test | unproven; scheduled_test | Workflow is merged on main with Monday 09:07 America/Indiana/Indianapolis schedule; journal reports switch enabled and preflight passed. First actual schedule event/receipt and protected Console delivery are not yet independently accepted. |
| comind-runbook-operator-observation | unproven; live_manual_trigger | PR #611 live completed-turn metadata and replay readback passed, but operator-assisted capture is not an unattended trusted collector. No genuine expected-progress checkpoint or human-origin stall is established; source-method authorization remains unverified for unattended consumer collection. |
| foundry-temporal-hour-trial | verified_scenario; ephemeral_test | One-hour isolated Temporal timer/Signal/worker replacement and deadline shutdown passed. Trial is stopped; no persistent hosted Foundry task claim or terminal semantic result was proven. |
| railway-rse-on-demand-sandbox | unproven; on_demand_test | Owner evidence records one browser-controlled execution/hash/destroy and zero-active readback. Official scoped SDK runner, unattended cleanup, token binding and actual post-run cost reconciliation remain open. |
| approval-runbook-isolated-process-proof | verified_scenario; ephemeral_test | An isolated process integration proof over synthetic data is not a live provider outage, an unattended service, personal ChatGPT collection, or consumer wake acceptance. |

## Executed process proof

`server/scripts/aed-approval-process-proof.mjs` composes the existing CE approval planner, RunBook lifecycle runtime and unchanged canonical SQL event writer. It accepts only a dedicated loopback PostgreSQL 17 database named `comind_approval_process_proof`. Remote, shared and query-modified targets fail before a connection. It creates a synthetic schema and refuses an existing one. No live database or external provider is mutated.

The producer commits and exits 75 without returning its receipt. A separate process reads durable state, classifies the operation completed, and invokes the runtime replay path without another source read or write. For concurrency, the driver holds the actual canonical receipt lock until PostgreSQL reports two independent writers waiting. On release both receive the same event. It also proves a verified-unapplied bounded retry, a platform-required hold, unavailable readback after closing one client, two unaffected authorized tasks, and independent verification of five receipts with zero held-operation writes. The unavailable case is a client interruption, not a provider network outage.

Local PostgreSQL 17.12 passed the lock-contention proof. All eight child processes exited; the database listener was independently verified closed. [Permanent local JSONL](../evidence/aed-approval-process-proof-20261130.jsonl). The hosted PostgreSQL job retains its own JSONL for 30 days; the issue and canonical RunBook retain permanent run/job references and a result summary. No inference is called. This establishes isolated process behavior, not persistent hosting or consumer ChatGPT recovery.

## Freshness corrections

- Cloudflare API authentication works and lists four Workers. The former blanket access blocker is superseded. Scripts are listed separately; deployment does not prove endpoint health or recovery. Resolve the approval/proxy runtime owners before mutation.
- Railway Test has the existing API and Postgres online, without a persistent Temporal/Foundry worker. `/live` returned 200; `/ready` returned 503 `usable_principal_unavailable` after bounded Test principals expired. No credential rotation was performed just to make readiness green. The old staged patch has zero changes, not an unapplied deployment.
- Railway's RunBook scheduler stays undeployed. GitHub DRB-004 is the sole configured weekly path on main, Monday 09:07 Indianapolis time. The existing owner and scheduled verifier must inspect the first actual scheduled receipt and protected Console. No duplicate scheduler/test was started.
- Current GER preview is READY at `2f1b42871d99c1a3c6998482036fc0b4c7ff641d`. Current signed Deny is preserved. Unrelated-account denial and owner security acceptance remain open.
- #611 proves operator-assisted completed-turn metadata and replay, not an unattended collector or genuine stall. The current RunBook flags supported-source authorization as unresolved for unattended consumer collection. Continue CoMind-owned and native supported sources.
- The Foundry hour trial is stopped and its cutoff passed. Do not rerun or extend it for this registry.

## Ownership, limits and rollback

#592, #489/#491, #569, #555, #542, #584 and #586 retain implementation and live acceptance. None closes merely because this registry or isolated proof passes. Source, credential, financial and subject-consent boundaries stay with their owners. No broad grant, Production action, paid host, schedule or browser send is introduced here. Revert the proof/registry files to roll back, preserving durable evidence. Refresh route facts after new owner evidence, changes or material staleness before making a readiness claim.
