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
