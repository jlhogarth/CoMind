# Governance Forward Thinking Autonomous Implementation

Owner: [CoMind #646](https://github.com/jlhogarth/CoMind/issues/646). The first implemented outcome verifies the observed PR workflow runs at one exact revision of an open CoMind pull request. It supports owner-local MCP delegation, correction and pause, priority selection, signed event wakeups and interrupted read recovery. The protected ChatGPT and Foundry integration remains open.

## Operator and worker

Run from the repository root with Python 3. The local operator's OS identity owns a mode-0700 state directory. Use a separate directory per owner. SQLite is a local assignment and receipt journal for this Test adapter. GitHub, the Foundry task/lease system and the Development RunBook retain their respective authority. This process accepts no arbitrary command, repository, destination, or paid action.

Start the worker with `python3 scripts/governance_outcomes/owner.py worker --state "$COMIND_OUTCOME_STATE"`. Use a second process with mode `mcp` for a local stdio MCP client. Both use the same private state directory. Mode `once` runs at most one eligible inspection. Stop the worker through its process supervisor. Termination preserves receipts. Never expose the stdio interface over an unauthenticated network transport.

| Tool | Purpose |
| --- | --- |
| delegate | Enroll a PR, full head SHA and priority 0–9. Duplicate enrollment reopens the same assignment. A conflicting SHA requires explicit steering. |
| status | Read revision, owner note, state, attempt count and independently fetched GitHub workflow links. |
| steer | Compare the expected assignment revision, change the target SHA, priority, note or pause, and invalidate stale in-flight evidence. Free-text notes preserve operator intent. Only the structured fields change worker behavior. |
| wake | Signal that the expected head merits another read. Terminal and paused states remain held. |
| ready | Rank eligible read-only assignments by operator priority and retry time. A supplied remaining window under the 120-second reservation yields no candidates. The caller supplies verified time information. The result carries no spending authority. |

The GitHub event origin is `python3 scripts/governance_outcomes/events.py --state "$COMIND_OUTCOME_STATE" --port "$COMIND_EVENT_PORT"`. It binds loopback, expects a dedicated secret in COMIND_TEST_WEBHOOK_SECRET, and accepts signed workflow_run completion payloads at /events/github. Protected HTTPS termination, provider registration and secret enrollment belong to the hosted Test owner. A signed event makes a due check eligible; the independent provider read produces the actual evidence.

## Expected failures and recovery

- Unknown or changed SHA, upstream closure or failed CI holds the affected assignment. Read the receipt, correct through steer, then resume.
- In-progress CI, empty provider responses and transient HTTP failures back off. After eight attempts, inspect and explicitly resume. An expired 120-second read lease supports replacing a dead worker.
- A stale concurrent correction is rejected. A correction arriving during a read fences its receipt. A replayed signed event cannot manufacture completion.
- The worker reads the PR head before and after enumerating pull-request workflows. It requires the CI workflow and successful observed latest runs for that PR/head. Above 100 matching provider runs the operation holds. Branch protection, deployments, downstream acceptance, physical iPhone use and release readiness require separate evidence.
- Residency requires durable host storage, an enrolled owner, scoped action authorization and an independently verified stop. A recurring watch or an ephemeral GitHub runner cannot stand in for a resident worker.

## Acceptance and remaining work

Run `python3 -m unittest discover -s scripts/governance_outcomes -v` and `node --test server/test/live-recovery-registry.test.mjs`. The process-death fixture exits inside a claimed read, then a successor reopens the same database. The live first case was [PR #644](https://github.com/jlhogarth/CoMind/pull/644) at 63aef4cf478fac78fc846a9517fde0d77bd5790b, with six observed successful workflows including [CI](https://github.com/jlhogarth/CoMind/actions/runs/48928926809).

Next integrate the private hosted MCP transport with a verified owner identity, stable scoped storage and the existing Foundry enrollment. Verify that two authenticated chat sessions can steer the same assignment, that a second owner is denied, and that correction or revocation stops the next effect. Bind an actual credit event and signed GitHub delivery, reconcile the assigned consumer receipt, then verify stop and restart. The #640 owner supplies the protected archive-to-Chat action and confirms physical iPhone acceptance. A user-authorized note alone cannot authorize executing a new action. #630 retains its monitor-only scope.

## Authority and rollback

T1 for the isolated adapter; T2 for hosted cross-agent state changes. GOV-DEV-016 applies at any paid admission, GOV-DEV-017 at each dependency, and AED-APP-002 at rollout. The default proof uses Python's standard library, no model call and no provider write. Stop both processes to disable, preserve the private directory for readback and revert the implementation commit to remove the adapter. Maintain evidence only in approved private storage when it contains owner notes.

## Protected transport and credit opportunities

The streamable HTTP MCP resource is implemented in remote.py using the official MCP Python SDK. Install requirements.txt before running the full suite. Start the resource on its loopback origin behind a protected HTTPS ingress. Configure COMIND_TEST_ISSUER, COMIND_TEST_RESOURCE (the exact HTTPS /mcp URL), COMIND_TEST_JWKS_URI, COMIND_TEST_SUBJECT, COMIND_TEST_CLIENT and COMIND_OUTCOME_STATE from the independently verified Test enrollment. JWT access tokens must have the RS256 signature, at+jwt type, expected issuer, audience, owner subject and client, expiry, issued time and outcomes.read scope. Mutations also require outcomes.steer. Disconnect the ingress and stop the server to revoke service immediately. This adapter verifies signed tokens locally until expiry; the issuer controls their issuance and lifetime.

The apply_credit_window tool accepts an evidenced opportunity from the authorized caller, an absolute Unix deadline and a maximum job count. It selects only enrolled ready or waiting read-only jobs, gives each a conservative 120-second reservation, wakes the selected jobs, journals the selection and replays the same result for the same evidence URL and deadline. The caller verifies the credit event and effective date. This tool neither inspects nor redeems a personal credit balance. Remaining acceptance requires actual ChatGPT OAuth registration, a provider event delivered through the protected ingress, and a signed-in second chat plus an independent device receipt. The HTTP integration suite exercises two separate clients and signed Test tokens, including wrong-owner, wrong-client, wrong-audience, expired and insufficient-scope cases.

## Evidence-triggered continuation in Development/Test

See the [L4A capability map](L4A-AUTONOMY-MAP.md). The single-owner worker can check two or three stacked CoMind pull requests after one enrollment. Each successor must be based directly on the exact head of its predecessor. Use the private stdio MCP tool `delegate_chain` or the protected HTTP tool with `outcomes.steer`. Supply `prs` in base-first order, their parallel full `shas` array and integer `priority` from 0 to 9. Read the heads from GitHub before enrollment. Use a fresh private trial directory. The call rejects overlap with existing assignments, cycles, duplicates and conflicting re-enrollment. A replay returns current state without resetting a pause.

1. Run the normal owner worker against that directory. Only the first check is eligible. A verified result atomically offers the next read, keyed by the successor PR and revision. The offer binds the source assignment, revision, SHA and workflow evidence by SHA-256. A digest checks consistency inside the trusted journal. It does not authenticate an external sender.
2. The receiving process re-reads upstream CI, verifies unchanged evidence and checks the successor's base, head and reported workflow results. It commits acceptance, the new result and any next offer together. Read each assignment through `status`. A non-null `handoff.accepted_at` records a successful consumer check. A pending offer only means delivery is eligible. CI here measures observed runs for a PR head. It does not certify a merge build or functional acceptance.
3. On changed evidence, inspect the first affected assignment. Use `steer` with the current revision to refresh it after review. Steering invalidates downstream claims and results, preserves explicit pauses and keeps dependent steps held until fresh verification. Pause the root to stop the chain. Terminate the worker to stop all local polling. An already-started provider read may finish, but a fenced result cannot advance work. Retain the journal for readback. Revert the change to remove this capability, keeping chain journals separate from older workers.

The hosted #647 trial enrolls [#620](https://github.com/jlhogarth/CoMind/pull/620), [#628](https://github.com/jlhogarth/CoMind/pull/628) and [#644](https://github.com/jlhogarth/CoMind/pull/644). It interrupts the first worker, restores the private trial journal on another runner, verifies pause and resume, then starts separate consumer processes from the offered receipt. The final audit requires one claim and one verified outcome per current revision, two accepted handoffs and no runnable duplicate. GitHub retains the disposable synthetic-owner journals for one day and public CI receipts for seven days. No owner credentials, real private notes or production data belong in those artifacts. A closed or retargeted trial PR requires review of the test enrollment. Cancel the run to stop hosted work.

One normal chain traversal costs at most 18 GitHub read requests plus three for trial enrollment, excluding bounded retries. A single step uses up to nine reads, with an eight-second socket timeout and 120-second read lease. A repeatable read can be reclaimed after interruption. This adapter never retries a write to a provider. Cross-worker receipt handling is T2 under #646, GOV-DEV-016/017 and AED-APP-002. The existing route remains unproven for continuous service. No Foundry mutating lease, paid model call, automatic merge, identity change or Production action is provided.

## Persistent machine enrollment for #646

The Development/Test service uses Supabase Edge Functions in the isolated Foundry Test project. It keeps assignment snapshots and append-only transitions in the private PostgreSQL schema `outcomes_646`. No dedicated always-running VM is required. The endpoint and journal persist between requests. Edge execution is demand driven. This profile has no connection to personal conversations, Production or paid model execution.

### Separate CoMind OAuth issuer

The founder authorized OAuth 2.1 on CoMind Foundry Test only. The approved settings are server enabled, dynamic registration disabled and authorization path `/comind/oauth/consent`. The project Site URL remains the development loopback origin. No personal client or consent has been enrolled. Keep client registration closed until a protected CoMind consent page, the exact callback from the intended client, a verified owner and resource-specific permissions have been established. A project identity token cannot substitute for a CoMind grant. The deployed machine verifier still accepts only its pinned GitHub Actions identity and a current run grant.

Run `python3 scripts/governance_outcomes/hosted/verify_issuer.py` to check the two public discovery documents and signing metadata. For an independent hosted check add `[gov646-issuer-proof]` to the owner draft description before submitting the revision and remove it after recording the result. This makes three fixed HTTPS GETs without a client credential. It refuses redirects, unexpected issuer or endpoint values, missing S256, advertised dynamic registration and missing public signing keys. Use the authenticated Management API to check the actual registration setting too. Discovery describes issuer capabilities and cannot establish user access.

Only the protected personal adapter can use an enrolled owner token. Require a single exact audience, the assigned client and subject, the expected issuer and signature, and `outcomes.read` with optional `outcomes.steer`. Reject mixed audiences, unrelated scopes and identity-only tokens. If the issuer cannot supply this token profile, keep the personal route closed. Verify an approved claim mapping or a resource-specific issuer before enrollment. Keep the #633 and #640 owner checks separate.

For rollback, reconcile the three settings and client inventory before changing anything. If still isolated and unused, disable the OAuth server, retain disabled dynamic registration and restore the prior unset path through the approved management connection. Re-check discovery and the existing machine service. If a user or client appears, stop and reconcile with the owner first. Never erase evidence or rotate project keys as part of this rollback.

### Trust and admission

The audience is the exact Test endpoint `https://xqpbvkoidkpdgjwzlpxh.supabase.co/functions/v1/outcomes-646/mcp`. A valid GitHub Actions machine identity and an active exact-run enrollment are both required. The function verifies the GitHub signature and issuer itself because the gateway's project JWT checker cannot validate the Actions issuer. Only this new function uses the custom verifier. Never disable database RLS or change shared Auth settings. Invalid or expired identities receive 401. An authenticated machine without a matching active grant receives 403. No identity token is written to the journal.

1. Verify the project, Free plan and ownership of the function before using the migration and verification pair in db/operations for gov646_foundry_test. Check the deployed sources against the four application modules in scripts/governance_outcomes/hosted. The isolated worker is a no-login role. The Edge runtime starts each transaction with SET LOCAL ROLE. Only enrollment administrators can authorize a run.
2. For the approved #647 pull request, read the actual GitHub workflow run, exact merge ref and both parents, head revision, run attempt, repository ID, actor and stacked target heads. Hold if anything changed. Enroll one reviewed execution in a transaction by inserting its run_id, attempt, merge_sha, head_sha and ordered targets (#620, #628, #644) into outcomes_646.enrollment with enabled true and a short expiry. Insert the corresponding empty journal row in the same transaction. Confirm by readback. Never authorize the CI job to self-enroll or to set its own expiry. Do not reassign a used run ID.
3. The first hosted client verifies denials and controls an exact Test sequence with delegate_chain, status, ready and steer. A controlled pause and resume are mandatory before reads. The second client reads and verifies the committed results. Owner or controller revocation takes the enrollment row out of the worker's RLS projection. Disable the exact enrollment after the independent receipt check. The consumer verifies the same signed client is denied. Save the run, outcome and timing in the RunBook. No shared credential is created.
4. On disconnect, compare journal version and evidence first. Status and enrollment replay wake bounded work for the same admitted run. Each step rechecks upstream evidence and each claim has a 100-second deadline and three-attempt ceiling. The worker commits the receipt and next offer in the same transaction. Expiry or revocation closes access. Read-only calls already in progress can finish without advancing a revoked claim. A fresh grant needs new evidence. Preserve previous journals, stop the workflow and revoke the exact grant to roll back. The endpoint fails closed with no eligible grants.

### Evidence boundaries

Both hosted clients check the same three PRs through the GitHub API with the job's ephemeral read-only repository token. Only the two final probe steps receive it. They send it only to fixed GitHub PR URLs and refuse redirects. The separate audience-bound identity authenticates the MCP client. A GitHub denial stops the independent audit. A generic 403 is insufficient for shutdown evidence. Require the service's exact missing-grant response after successful replay and independently verify the grant was disabled before expiry. Retain each journal and use a fresh, reviewed run after an unsuccessful trial.

The Test operation uses T2 cross-worker receipts, L4A, GOV-DEV-016/017 and AED-APP-002. No changes to #569 work leases, #630 monitoring sessions, #640 branch acceptance or #633 user enrollment. Normal traversal uses up to 18 public GitHub reads plus client-side confirmation. Triggered background work is bounded by each request lifetime. A durable journal can recover on the next authorized request after eviction. Unattended wake from a signed provider event, protected personal OAuth enrollment and physical device acceptance require independent proof. No release or merge permission follows from the machine trial.

Run the Deno tests for auth, engine and inspect from the hosted directory with Deno 2 and run db.test.mjs with Node 24 after installing the locked server dependencies. These use synthetic keys, fetch fixtures and isolated PostgreSQL. The live test uses the owner-only jobs in governance-outcomes-test.yml.

### Controlled replacement

The independent artifact trial on #647 uses the ephemeral job token only for the three approved PRs and fixed, commit-specific workflow listings. Grant PR read on claim and PR plus Actions read on recovery and consumption. Refuse redirects, a different repository or merge ref and missing identity. The interruption subprocess and final audit need no token. This avoids relying on the shared anonymous GitHub quota. The public issuer check remains separate.

The first live [signed machine run](https://github.com/jlhogarth/CoMind/actions/runs/48955743035) verified 401 for anonymous and wrong-audience calls, 200 after enrollment, two accepted handoffs and 403 after grant shutdown. To exercise a deliberate interruption in isolated Test, the separate interrupt.ts entry records the first claim and exits before the first provider read. No request field can turn this mode on. Deploy it only to the empty-grant Test endpoint for this check. Read back the interrupted claim, then replace that build with the normal index.ts entry and verify all files. A subsequent admitted request can reclaim after the original 100-second lease. Expect two root claims, one provider outcome for each PR and exactly one accepted handoff per child. Revoke the grant and check the projection again. The normal entrypoint is always index.ts. Use the private journal to distinguish a controlled interruption from unexpected replay.

For an approved live window, add the literal marker `[gov646-machine-proof]` to the draft #647 description before the Test revision is submitted. Remove the marker after the run. It only selects jobs. It grants no access. All future live checks still require an independently reviewed, expiring run grant. A skipped job cannot establish live acceptance.

## Native recovery integration boundary

Reuse the #600 native Tasks observer with the existing #643 admission and
lease projection, rather than implementing another retry/poll/queue stack.
See [the integration methodology and verification](../provenance/2026-12-30-governed-native-recovery.md).
The isolated candidate adapter has no live broker, release or authentication
authority. Keep the existing governed route held until the canonical native
association, scoped identity, independent reviewer and original conversation
consumer readback are accepted.


## 2027-01-01: Keep routine recovery CI independent of historical live PRs

The previous live trial enrolled #620, #628 and #644. The first two have closed and the third no longer has the expected stacked base. The exact-head rejection is correct; routine recovery CI must not depend on those historical PR lifecycles. No changes to independent issuance, reviewer, real Foundry or conversation-return authority are made here.

- Default recovery job runs the existing Python and native adapter tests, plus a five-process offline trial: durable claim, actual process exit, successor recovery with pause/resume, two separately launched consumers, then audit. Synthetic GitHub responses use disjoint identifiers, the same exact-head inspector and durable SQLite execution. The final receipt is explicitly labeled `synthetic-contract-only`; fixture journals cannot be consumed as live journals. No GitHub API credentials, model inference, artifacts or paid services are used by the added step.
- Existing historical live jobs are selected only by the existing PR #647 owner on the same repository with the explicit `[gov646-live-chain-proof]` or `[gov646-machine-proof]` marker. Before live claim, all enrolled PRs must remain open, same-repository and correctly stacked. Invalid enrollment stops before a durable assignment. Selection is not an authority grant. A fresh live chain requires explicit owner enrollment; never substitute synthetic evidence for independent live acceptance.
- Local verification from repository root: `python3 -m unittest discover -s scripts/governance_outcomes -p 'test_*.py' -v` (45 passed); `COMIND_NCAP_ADAPTER_PATH=/path/to/pinned/adapter node --test scripts/governance_outcomes/native_recovery.test.mjs` (7 passed, adapter SHA-256 95bcdfc8020af82e04c23b599ef52970dc3ae8aa22f83728a2aae3b65046c124). The new Python tests cover independent process boundaries, scope isolation, stale/closed chain and wrong-base rejection, and duplicate claims/consumption.
- Hosted acceptance: inspect the workflow on the exact new PR head; ordinary recovery must pass and live jobs must be skipped without the explicit marker. This is not a live execution claim. Cost boundary: standard included runner only, no new artifact footprint from this change; keep existing $0 paid Actions stop. Hosted billing itself is separate from test results.
- Rollback: revert this atomic change on the existing branch, leaving historic receipts intact. The legacy live chain will again be a routine CI dependency until replaced. Do not rewrite prior run records or handoffs.

Reusable gate: distinguish **runtime mechanism**, **provider boundary** and **governed live outcome**. Test the mechanism with disjoint synthetic inputs, verify actual provider observations separately, then accept only a fresh independently authorized live outcome. Preserve failure evidence and scope labels at each gate.
