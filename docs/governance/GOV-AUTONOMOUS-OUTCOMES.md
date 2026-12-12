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
