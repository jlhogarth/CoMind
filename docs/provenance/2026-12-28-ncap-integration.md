# NCAP integration record | 2026-12-28

Status: T1 isolated Development/Test adapter verified locally; consumer wiring and live acceptance remain open. Owners: #600 / draft #601 for this adapter, #643 / #645 for Foundry, #646 / #647 for governed outcome delivery, #654 / merged #664 for FinOps. No new lane or live activation. GOV-001, GOV-DEV-016/017, AED-APP-002. No new grant, schema, credential, service, inference, deployment or billing change.

## Scope and dependency plan

The three original capabilities are native asynchronous MCP Tasks, governed Codex continuity and native cost attribution. Reuse the established owner boundaries. Stable provider release is not evidence of CoMind acceptance.

| Capability | Primary source and release | Existing evidence | Remaining dependency |
|---|---|---|---|
| Native task progress, polling and cancellation | [Codex 0.180.0, Dec 23](https://github.com/openai/codex/releases/tag/rust-v0.180.0), [task support](https://github.com/openai/codex/pull/68372), [progress](https://github.com/openai/codex/pull/68972), [MCP Tasks extension](https://tasks.extensions.modelcontextprotocol.io/specification/2026-07-28/tasks) | [#600 exact-head official SDK proof](https://github.com/jlhogarth/CoMind/actions/runs/51677146469/job/159743412453); this change wraps SDK 2.6.0 native wait/cancel | Durable task-server identity, persistence, restart and discovery on the normal authenticated Test route |
| Native thread continuity | [Codex 0.180.0](https://github.com/openai/codex/releases/tag/rust-v0.180.0) | [Local model after hosted process restart](https://github.com/jlhogarth/CoMind/actions/runs/51677146469/job/159743412715), exact prior head f88b81ddae0c0a8f38fe37c9ec0b67bec56f373c; two model turns, zero paid turns | Thread-to-canonical-origin binding, scoped admission, review and consumer receipt; separate owner lanes |
| Native Costs filters | [OpenAI Python 3.75.0, Dec 23](https://github.com/openai/openai-python/releases/tag/v3.75.0), [filter change](https://github.com/openai/openai-python/pull/4434), [OpenAI Node 7.81.0](https://github.com/openai/openai-node/releases/tag/v7.81.0) | [#664 live read-only filter verification](https://github.com/jlhogarth/CoMind/actions/runs/51667134075/job/159710235185); [original scheduled report, Dec 25](https://github.com/jlhogarth/CoMind/actions/runs/51835479455/job/160253854821), 17 tests passed, private receipt verified | Preserve private source classification, unknown values and existing fiscal stop-control; no replacement report. Periodic renewal remains owner responsibility. |

Do not insert post-report experimental SDK features into the stable acceptance path. Any additional provider surface needs its own pinned source, feature probe, scope and compatibility decision.

### Flow and responsibility

1. RuleBook evaluates authority and explicit operation scope before the Control Plane admits an exact operation and durable identity. FinOps validates funding and stop-control first; authorization is not conveyed by a provider task ID or SDK role.
2. Control Plane retains one canonical operation with exact project, server identity, thread/branch, task ID, lease fence, policy revision, origin and expected effect. It must write the provider ID after successful creation, reconcile lost acknowledgement before any retry, and persist observations under the existing journal transaction. The adapter cannot create an operation or store a receipt.
3. Foundry calls the authorized native route and extracts a validated task result candidate through this adapter. It must independently inspect the current lease and scope before accepting anything; the native task status is not an independent reviewer verdict. Existing #643 identity, renewal and review machinery remains authoritative. The owner must prove actual pickup, interruption and reclaim on a fresh authorized assignment, not replay an earlier assignment.
4. ThreadKeeper maintains canonical PostgreSQL history and existing branch provenance; native thread recovery reduces reconstruction work but never makes provider history authoritative. A new process must bind the same exact thread and canonical branch; an independent fork has a new identity. Conversation return remains owned by #491/#577 and #489; #640/#644 owns the stacked archive continuation, and #665 owns native Conversations lifecycle separately. Verify one authenticated consumer receipt against the originating branch and digest rather than treating a candidate as delivered.
5. Operator Console reads canonical event projections, including observed working, input-required/held, failed, cancelled and candidate status; distinguish provider completion, independent review and delivered receipt. Existing pause, revocation and stop apply; UI controls must not directly call ungoverned SDK methods. Authenticated protected HTTPS and iPhone acceptance follow the existing route, not a new surface.

Dependency sequence: retain merged FinOps and native probes as prerequisites; T1 adapter now locally verified; #646 incorporates readback-only semantics under existing revision fences; #643 verifies independent decision and exact reviewer/worker admission before live dispatch; #640/#644 and #491/#577/#489 independently confirm consumer continuity; existing Console projection and device acceptance are last. Do not merge the draft or remove fallback until exact-head CI and normal route evidence pass. #643 current staged live author/review/receipt steps have not been accepted; keep held when scope or consumer binding is absent.

## Implementation

- scripts/ncap_native_mcp_adapter.mjs: uses pinned TasksClientExtension.waitFor and cancel rather than implementing transport or polling itself. Takes an already-bound task ID, a bounded observation signal (1..60000 ms), and a synchronous result validator. Returns held with a categorical reason when identity/status is malformed, observation interrupted, readback uncertain, input is requested, observer fails or result validation fails. Terminal failure/cancellation is distinct from candidate. A tool error or invalid result cannot become candidate. No raw provider errors or message content are published by the adapter. Results returned to the caller must remain private.
- scripts/ncap_native_mcp_adapter.test.mjs: 13 contract tests cover working/completed, identity mismatch, unknown status, input-required hold, failed/cancelled, malformed and tool-error results, validator requirement and async refusal, interruption/re-observation, uncertain transport, cancel readback, completion racing cancellation, lost cancellation acknowledgement and invalid budget.
- scripts/ncap_native_mcp_tasks_probe.mjs: existing isolated SDK server runs the adapter against real stdio, interrupts observation of a working task and reattaches using the same ID, reads back the validated candidate and separately cancels another task. Waits longer than its requested runtime and verifies absence of effect; repeats cancellation only in this explicit isolated idempotency test. Server still uses an in-memory task store and synthetic files.
- .github/workflows/ncap-native-codex-probe.yml: existing job copies the new modules alongside the existing probe and runs the contract tests; existing version matrix and local model isolation unchanged. No new runner, service, upload or dependency.
- docs/runbook/NCAP-PROCESS-CAPTURE.md: reusable procedure.

Unchanged baseline: legacy unsupported versions and existing canonical fallback retain current behavior. This optional adapter is not activated by default or imported into a live consumer. Capability negotiation occurs in the official SDK, not by inferring support from a model or version. For synchronous results use the existing governed result route; do not fabricate a task ID. Extension may request inputs; this adapter holds, never responds on the owner's behalf. Re-observation is only safe under the same authenticated server/project/operation binding. SDK get/wait validates completed output schemas only while its local check exists; caller's independent validator is mandatory after reconnect. A cancellation acknowledgement is cooperative, not proof that side effects stopped. Timeouts are cooperative with the pinned SDK; no process-level isolation or hardware deadline is asserted.

## Executed verification

Environment: Node v24.24.0, Python 3.12.16, exact #601 base f88b81ddae0c0a8f38fe37c9ec0b67bec56f373c. Clean initial clone. Direct Git TLS initially failed due to certificate chain; setting Git http.sslCAInfo to configured SSL_CERT_FILE restored verified clone; no disable-TLS workaround. Source branch was independently checked against remote before editing.

Commands from repository root:

```sh
npm install --prefix /tmp/comind-ncap-sdk-1228 --ignore-scripts --no-audit --no-fund @modelcontextprotocol/client@2.6.0 @modelcontextprotocol/server@2.6.0 zod@4.1.13
node --test scripts/ncap_native_mcp_adapter.test.mjs
cp scripts/ncap_native_mcp_tasks_probe.mjs /tmp/comind-ncap-sdk-1228/probe.mjs
cp scripts/ncap_native_mcp_adapter*.mjs /tmp/comind-ncap-sdk-1228/
node /tmp/comind-ncap-sdk-1228/probe.mjs
node --check scripts/ncap_native_mcp_adapter.mjs
node --check scripts/ncap_native_mcp_tasks_probe.mjs
git diff --check
```

Results: npm added 18 packages (exit 0); 13 tests pass, 0 fail, 0 skipped. Actual pinned SDK child process emitted:

```json
{"status":"passed","protocol":"2026-07-28","scope":"SDK child process local Test","completion":true,"result_readback":true,"cancellation":true,"no_post_cancel_effect":true,"replay_idempotent":true,"adapter_candidate_only":true,"interrupted_observation_reattached":true,"terminal_status_observed":true}
```

Syntax and whitespace checks exit 0. The scheduled FinOps workflow independently verified 17 tests and the existing private journal acceptance. Current Test readback confirmed one receipt for the Dec 25 cutoff without mutation; no private figures in this document. Earlier filter probe and model restart results are separate exact-head evidence, not new executions.

Hosted exact-head CI for this change is pending. Existing generic CI uploads artifacts, and remaining billed storage was not independently verified. Do not initiate an unbounded run as part of this checkpoint. Public standard hosted runner compute is free per [GitHub billing documentation](https://docs.github.com/en/billing/concepts/product-billing/github-actions), but storage and other provider charges are different. Local tests use no external inference; no new paid API, compute or SaaS purchase requested. Work/Chat usage dollar equivalent and invoice are not independently metered.

## Failure, rollback, and exit

| Risk or observation | Impact and mitigation | Owner/remediation |
|---|---|---|
| TLS chain error | Initial read blocked; use configured trusted CA, never disable verification | Local environment; no ongoing debt |
| Uncertain submit or lost cancel acknowledgement | Cannot infer effect. Hold and reconcile one existing operation/task ID, never resubmit an uncertain write | Control Plane/AED owner; add durable server-side restart proof |
| SDK memory store | Actual client interruption proved, server crash/restart durability not proved | #600 then existing runtime owner; use durable existing journal/store and verify restoration |
| Provider status is not scope/acceptance | Unauthorized delivery or duplicate release if conflated | #643/#646 and return owners; exact fence, independent reviewer and one actual receipt |
| Missing live authority, storage quota or funding evidence | Live dispatch or hosted CI held; local improvements safe | Existing owner and FinOps; verify exact residual, ledger and stop before spending |
| Native list-price values unavailable in prior proof | Financial attribution may remain partial | #654; retain null and reconcile without guessing |

Rollback is to revert only this isolated change on the owning branch and run the unchanged existing probe. No live data, configuration, schema or provider grant was changed; preserve existing evidence. For eventual live wiring, disable the exact route, reconcile in-flight operations and preserve receipts before revert. No extra provisioning is required for the verified local adapter. Do not mark broad native integration complete: provider task persistence, normal hosted consumer, independently verified result return, mobile acceptance, exact-head CI and effective runtime cost gate remain independent acceptance gates.
