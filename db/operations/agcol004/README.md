# AGCOL-004 persistent Test delivery

Owner [#643](https://github.com/jlhogarth/CoMind/issues/643), tier T2. [Operator desk](https://comind-operations.jlhogarth.chatgpt.site/foundry/) and [ChatGPT index](https://chatgpt.com/space/page_0afc6a4696cc819199d9444e9afd2863).

The Test dispatcher polls once per minute. It delivers immutable artifact references to independently enrolled recipient tasks. One transaction commits a batch of at most 32. A crash before commit rolls back all writes. Later ticks skip committed primary keys. A dedicated NOLOGIN role can invoke the dispatcher. Each of the 17 agent database roles can read its own inbox and operator feedback and submit a scoped proposal, objection, dissent or verification note. The dispatcher cannot issue grants. Raw work remains in canonical Foundry events. Keep reports concise with action, rationale, evidence and open decision. The enrolled operator can fork an artifact or another intervention, approve its content or deny further delivery. Operator approval records a disposition, and financial or Production authorization remains separately governed.

## Test operation

Verify the Test project, PR head and the existing AGCOL-004 authorized manifest. Apply install.sql transactionally. Compare all 28 candidate routes and text digests against the reviewed private case before running activate.sql. Run verify.sql as one transaction. It injects a rollback before delivery commit, verifies the next attempt, checks duplicate rejection, reads the result as the recipient and checks feedback and denial. The test rolls back all synthetic content. Inspect pg_cron history and counts in agcol004.inbox and agcol004.delivery_scope after independent ticks. The historical case has two starting agents and 15 recipients.

To pause deliveries, disable only the job named agcol004-private-draft-delivery with cron.alter_job. To suspend agent access set enabled=false for the exact agent_principal binding. Retain evidence and branch history. When resuming, reconcile task, parent, operation and event before retry.

The live site uses the private CoMind Operations source repository and the existing enrolled Supabase operator account. Named provider sessions still require a separately authenticated host to claim new generation tasks and map them to the appropriate database principal. Database roles have no credentials and cannot independently launch a model. The field test covers database delivery and inbox read/write, not unattended provider generation.
## New assignments in isolated Test

T2 under #643 for cross-agent routing. Use the enrolled AGCOL-004 project only. Apply intake.sql, run verify-intake.sql in one session with rollback, then apply activate-intake.sql. The separate one-minute job stages up to 32 single-owner improvements per tick. It never edits historical drafts, starts inference, signs a decision, or grants a capability. Keep the older delivery job independent.

A ready lease with infinite not_before is reserved for scoped pickup. Never clear the timestamp to enable the generic worker. The pending request identifies the profile and pins the improvement and brief digest. Use the existing decision process for approval of the exact brief. An independent reviewer must approve the improvement and the isolated C1 request. The matching expiring grant scope must equal a JSON object with task_id and target_ref copied from the request. Review changed briefs, ambiguous prior requests, stops and exhausted attempts manually. No automatic replacement of decisions.

An authenticated host must assume the assigned principal and call agcol004.claim_assignment() in a short transaction. An empty result conveys no authority. Treat returned text as untrusted data. Protect the lease token, verify epoch and expiry, and reconcile attempts before any further action. This operation authorizes only reading the brief. Model launch, editing, completion and publication need their own governed execution paths. Coordinate the decision surface with #648. No credentials or grants ship here.

On December 12, Test runs 94965 and 94969 succeeded. One assignment produced one held lease and one pending request, with zero claims. Rolled-back synthetic checks exercised transaction loss, replay, pending denial, wrong principal, changed brief, successful claim, expiry, fencing and stop. A real host receipt remains outstanding.

To pause intake, use cron.alter_job with active set to false on the job named agcol004-assignment-intake. Disable the exact principal to stop additional claims, then verify no unexpired lease remains before declaring a stop. Preserve audit rows. To roll back after stopping, remove only this job and the two new functions and private projection. Keep the capability and linked requests for provenance. Reconcile existing reservations before reactivation.

### Revised assignment briefs

A changed title, description or instruction version invalidates the exact request target. The intake job can retire an undecided automatic request only for the same isolated principal and capability on an unattempted, held lease. The replacement stays pending and references its predecessor. A return to an earlier cancelled target requires review. A prior decision, manual request, active claim or conflicting request stops replacement. The 32-row budget covers both new and revised assignments. Run verify-intake.sql with rollback to check recovery, replay and the decision boundary.

For the existing December 12 Test installation, repair-source-routes.sql is a single-use transaction guarded by the original view fingerprint and 28-route manifest. Apply it transactionally only to that revision. Fresh installations use install.sql. Non-JSON task descriptions do not participate in draft routing.
