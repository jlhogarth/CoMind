# #646 governed native recovery integration, Development/Test

## Scope and decisions

Owner #646 / draft #647, exact starting head d348cec6725cfeee843b051803ed356a2ad26f61. T1 isolated reversible adapter and contract tests under L4A; live cross-agent admission, storage and release are T2, controlled by their original owners. Controls GOV-001, GOV-DEV-016/017 and AED-APP-002. No new provider, queue, task store, scheduler, reviewer, outbox, credential, deployment, or paid API. #600 / #601 owns native transport; #643 / #645 owns Foundry admission, lease, author output and signed review; #648 owns independent decision; #491 / #577 and #489 own return transport/receipt; #640 / #644 owns archive-to-Chat; Operator Console reads existing projections. Canonical transcript and durable lease records remain authoritative.

The exact-head #601 native SDK 2.6.0 process-replacement proof (fed353f112e7e64d3683eef9aca37d6ae89b620b, https://github.com/jlhogarth/CoMind/actions/runs/52388964282/job/162048324815) is isolated and does not establish live authentication or autonomous pickup. Reuse exported observeNativeTask directly without copying it between branches. Until #601 is an approved common dependency, assembly of the two revisions is a Development/Test contract fixture. A deployable package must pin and verify the approved source before enabling this integration.

## Methodology and contract

1. A trusted Foundry broker verifies current exact task, project, request, grant, revision, author/reviewer, active lease and stop state via existing #643 authorities. At first native submission, durably associate the opaque native task ID and stable authenticated server/principal with the canonical operation. Persist acknowledgment; ambiguous submission holds and reconciles by authoritative lookup, never blindly submits again. Use existing recovery input/admission records as the candidate extension point; #643 must approve schema/read projection and atomic fencing before live use. No new queue. Missing association is a blocker, not a generated ID.
2. Authenticated connector supplies a session with independently verified stable logical server identity and principal, not a process ID or a model-supplied URL. Host supplies bounded private readBinding(task) and #600 observeNativeTask as trusted dependencies. No user-facing tool can supply these dependencies. Projection has exact task/origin/request/grant UUIDs, 40-char revision, distinct author_run and reviewer_run, positive epoch, native_task_id/native_server_id/native_principal, scope=test, state=leased, active=true, revoked=false, paused=false, and issued_at/expires_at/lease_expires_at (integer epoch milliseconds). Host authentication, query scope and mapping provenance need independent readback. Lease tokens stay in the author service.
3. recoverBoundNativeTask reads the binding before and after bounded native observation. Any mismatch, expired lease, authority change, invalid input, unknown acknowledgment, wrong task, pause or interruption holds. Native process replacement observes same stored ID, never calls original tool. Foundry lease epoch replacement requires independently authorized updated binding; adapter does not self-renew or transplant expired claim. Revocation while reading prevents candidate advancement. One text result of 80–4000 characters satisfies existing author draft contract; digest exact UTF-8. Draft is candidate only, private to worker, not acceptance or provider receipt.
4. Existing #643 work_private submit route must recheck current request, grant, lease token and epoch atomically at effect time. Verify canonical stored body digest and grant. Never persist solely because native task state is completed. Reconcile prior output/status if acknowledgment uncertain. Existing PROOF route validates exact stored artifact with separate identity and task-specific qualification; #646 neither executes nor approves it.
5. propose_recovered checks trusted independently read native association and candidate metadata against canonical author output and exact enrollment, then invokes unchanged forge_relay.propose. Existing route validates independent ACCEPT and original destination, reconciles outbox/consumer observations and uses stable task+origin key. Candidate metadata cannot release. Already delivered resolves to existing key; conflicting digest, pending/ambiguous or duplicate delivery holds. No new send path or fallback destination.
6. #491/#577/#489 release through existing authenticated outbox consumer with atomic idempotency, independent actual conversation receipt and stop. #646 proposes only; eligibility/synthetic readback is not actual delivery. Operator Console should project existing grant/lease, held reason, candidate vs reviewed vs delivered, and receipt reference. No shadow status table.

## Executed verification

Source adapter at exact #601 head has SHA-256 95bcdfc8020af82e04c23b599ef52970dc3ae8aa22f83728a2aae3b65046c124. Node 24.24.0 and Python 3.12.16. Existing installed Python SDK dependencies; no new install or paid calls. Separate clean worktree, original dirty workspace preserved:

```sh
d=$(mktemp -d)
git show fed353f112e7e64d3683eef9aca37d6ae89b620b:scripts/ncap_native_mcp_adapter.mjs > "$d/adapter.mjs"
printf '%s  %s\n' 95bcdfc8020af82e04c23b599ef52970dc3ae8aa22f83728a2aae3b65046c124 "$d/adapter.mjs" | sha256sum -c -
COMIND_NCAP_ADAPTER_PATH="$d/adapter.mjs" node --test scripts/governance_outcomes/native_recovery.test.mjs
rm -rf "$d"
python3 -m unittest discover -s scripts/governance_outcomes -v
git diff --check
```

7/7 Node and 42/42 Python tests pass, zero failures. Node exercises actual pinned observer with synthetic extension, including interruption/same-ID observation, pre/post authorization, foreign principal/server, epoch/revision/origin/grant changes, expiry, pause/revocation, cancelled/failed/input-required/no valid result. Final Node test invokes existing Python relay with simulated independent output/review/readback projections: missing review holds, ACCEPT produces original outbox key, delivered replay returns same key. Python tests also deny missing native binding, digest mismatch, changed ID, mismatched lease/grant and pending delivery. Contract integration, not actual live worker, provider authentication, signed review, database write or consumer receipt. Prior #601 actual SDK replacement evidence remains separate.

## Live acceptance sequence and stop gates

- Verify shared Test DB stability / SU-616560 with incident owner. No stress test/live mutation during resource impairment. Reconcile exact original WF643-REAL-001 enrollment and origin through #643/#648; latest recorded founder horizon elapsed, zero admissions/attempts at last recorded readback. Receive fresh independent signed decision and scoped grant; do not reissue historical authority.
- #643 adds only immutable native association to existing durable recovery record and scoped trusted query, with race-safe admission/claim and actual authenticated connector. Verify authorized owner and wrong-owner denial. Bind #600 approved adapter and exercise normal entry point. Stop if ID or grant cannot be verified, even after transport failure. No new service unless separately justified and approved.
- Run one authorized Test assignment, interrupt original server/worker, recover under verified lease and same native ID, submit via existing fenced author route. Independently check one canonical output/digest, qualified independent signed PROOF decision, one originating outbox delivery and independent consumer receipt; repeat reads must not repeat effects. Verify revoke/pause/stop and no unauthorized writes. No self-review, redirect or public deployment. Founder retains Operator Console and physical iPhone acceptance.
- Cost gate: local deterministic contract runs only; no new API/compute/SaaS spend. Verify included GitHub runner/storage capacity and hard stop before hosted follow-up. Existing CI can upload artifacts; no automatic paid usage or budget change. Additional paid resources require exact quote, billing scope, alternatives and approval. On failure preserve operation, reason and last verified receipt; never release ambiguous state.
- Rollback: do not assemble/enable candidate binding, revert isolated #646 changes, preserve canonical records and predecessor evidence, retain established route. No live state/migration to undo. After future rollout use existing scope revocation/stop and independent receipt reconciliation first. Do not erase receipts.

This extends [#600 process capture](https://github.com/jlhogarth/CoMind/blob/fed353f112e7e64d3683eef9aca37d6ae89b620b/docs/runbook/NCAP-PROCESS-CAPTURE.md), not a second process owner. Repeat six-stage method: identify exact authoritative owner, bind/verify, observe same native identity, reconcile canonical effect, independent review, existing return/receipt.

## Hosted verification preparation
The existing recovery job now uses a sparse checkout of the exact #601 revision,
verifies the source SHA-256 and runs the seven Node contract tests after the
existing Python suite. No additional job, new artifact, cache, provider call,
or credential. This does not deploy the native observer; the owning PR remains
separate. The existing recovery-job wall-clock timeout remains unchanged.
The GitHub Actions paid budget was observed at USD 0 with paid usage blocked on
Dec 30. Fresh signed-in GitHub billing overview: USD 0.74 of USD 18 included compute used,
0 GB of 2 GB included Actions storage used, and USD 0 billable Actions usage.
The existing account paid Actions budget is USD 0 with usage blocked. Standard
public-repository runners are free per GitHub official billing documentation.
The matching PR workflows use standard Ubuntu runners; machine enrollment and
issuer markers are absent from the PR. Proceed with ordinary synthetic CI once,
no paid budget change. Read back exact head workflows and post-run usage; stop
on any quota failure, never auto-enable billing.
