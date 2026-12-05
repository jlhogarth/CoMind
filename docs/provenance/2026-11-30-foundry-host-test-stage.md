# FOUNDRY-OPS-001 | Bounded host deployment candidate

Issue [#569](https://github.com/jlhogarth/CoMind/issues/569), branch
`issue-569-foundry-test-worker`, [draft PR #606](https://github.com/jlhogarth/CoMind/pull/606).
November 30, 2026. Development/Test only.

## Checkpoint and recovery

A ChatGPT client alert interrupted the deployment turn. The alert did not
establish the cause of the interruption or the effect of the provider request.
Supabase recorded the existing branch request as declined, and independent
branch readback returned zero. The request was not replayed. Installation
continued from [the tested terminal and acknowledgement recovery baseline](2026-11-30-foundry-test-terminal-restart.md),
commit `873058ffdc1abdbefbccc7955c4db4aa58e29cc8`.

The connected Supabase organization is on the Free plan and its separate
project quote is $0. The separate project makes sense for a short Test, with
the provider's Free quota and idle pause limitations. The current CoMind
database and the inactive historical project are excluded. The NCAP
approval does not fund this lane. No Supabase project, branch, credential,
grant or authorization was created for Foundry on this turn's initial checkpoint.

A dedicated private Railway `test` environment has two staged service slots
and a staged 512 MB Temporal history volume. The environment does not share
the AED or Operator Console private network. The worker's enable flag is
false. The connector accepts the build paths and stop policy in staging, but
returned `Service Instance not found` when asked to set replica limits on
the staged service. The runtime cost limits must be configured and read back
on empty services before a source is connected for activation. Neither
service has a running deployment. The existing AED and RunBook services
and workspace limit were left untouched.

## What the candidate changes

- Two Dockerfile builds under `server`: a dedicated Foundry worker and official
  Temporal CLI 1.9.1 verified by SHA-256. The latter uses the Test development
  server, headless, in namespace `foundry-ops-001-test`, with durable
  `/var/lib/temporal/temporal.db` on a required volume.
- Both commands require the exact dedicated Railway environment and an
  absolute cutoff no more than 30 minutes ahead. The worker shuts admissions
  six seconds early, drains one activity and has a hard stop. Temporal stops
  independently. Configure one replica, no automatic restarts, no public
  domain or TCP proxy, no cron, and no PR auto deployment.
- The worker refuses default database credentials, the shared Supabase
  references, and any provider key for paid model inference. It uses direct
  PostgreSQL 17 TLS with hostname and certificate verification and the
  `foundry_ops_569_runner` login. Enable outbound IPv6 on the worker for the
  Supabase direct endpoint; verify actual reachability from the checked host.
- `db/test/foundry-ops-569-runner.sql` is explicit Test setup, outside the
  automatic migration path. It requires the actual one-task authorization,
  installs the role disabled, and binds row policies to exact IDs. The role
  cannot change the request, decision, grant, or claim global work. The narrow
  RuleBook wrapper invokes the existing C11 and C17 controls within the same
  transaction. It does not grant generic RuleBook access.
- An operator uses the existing authorization request and grant to record the
  independent CLEAR review. The worker reads the live PR revision and current
  expiring decision and grant before selecting the exact lease row. This is
  one reviewed synthetic task. No worker-created CLEAR, queue sweep, global
  claim, whole-table lease lock, real model, or general repository actuator.
  The original isolated proof keeps its existing guard and fixture admission.

## Verified locally; provider acceptance still open

The TypeScript build passed. In disposable PostgreSQL 17.10 with canonical
Foundry and RuleBook SQL, the scoped role installed twice while disabled.
The worker adapter rejected a wrong workflow, changed revision, missing
CLEAR, wrong grant, privileged login and expired window. An unrelated
higher-priority task was invisible to the worker, unchanged by a direct
scoped update, and remained unclaimed. Two competing calls produced exactly
one committed attempt and two lease events, with one C11 and one C17 allow.
One terminal result reconciled even after the exact grant was revoked;
a different run could not reuse it. The PostgreSQL listener closed.

Separately, a real Temporal CLI 1.9.1 process started one isolated workflow,
was stopped, and reopened the same workflow and run from the same SQLite
file in a replacement process. An independent network probe confirmed that
the Temporal listener closed. The local SQL and Temporal tests do not
exercise authentication or compute on Railway or newly provisioned Supabase.
The branch CI builds both images and checks restart and cutoff with a
disposable volume on GitHub's runner.

## December 5 hosted admission result

Railway verified TLS 1.3 to the isolated Supabase direct endpoint with
certificate and hostname validation. An independent browser operation
removed the probe deployments. The subsequent Test canary started the
worker and its private Temporal service, but the worker reached admission
after the ten-minute CLEAR freshness window. Independent Supabase readback
found zero attempts, contexts, lease events, and terminal outcomes. Both
deployments were removed, the exact grant revoked and the scoped login
disabled. The prior approval decision remains immutable.

For a successor request, stage the exact binding and absolute cutoff with
the role disabled. Start the reviewed worker and wait for the log showing
that it is waiting for the scoped login. Start the private Temporal
service during the same bounded window. Record the independent fresh
decision and single-task grant and enable the scoped login only after the
provider shows the deployments are running. Before arming a new workflow,
the worker waits for that precise admission, then checks the current PR
revision again. Keep the ten-minute freshness requirement and the
original absolute cutoff. Reconcile the predecessor's exact unclaimed
lease before using it. An expired request remains part of history and
cannot supply current authority.

## Activation and reversal

1. Confirm the separate $0 Supabase project and independently read back
   its new project reference and DB version. Install only the required
   canonical Test schema, scoped role and single reviewed synthetic task.
   Bind the new expiring role through protected Railway variables. Never
   copy a shared database password or add a model credential.
2. Read Railway's current included usage. Materialize the blank services
   before attaching executable sources. Verify one replica, 0.5 vCPU and
   0.75 GB per service, the 512 MB volume, no public ingress, stopped / no
   source before activation, and no restarts. Approximately $0.025 in
   compute for two full 30-minute runtime ceilings at the published unit
   rates, plus storage and egress. Estimate only; do not treat this as
   a provider billing cap or change the workspace's global limit.
3. Pin both services to the reviewed passing head. Use a fresh exact UTC
   cutoff, exact Test environment, single task, enable flag, and provider
   readback. Before activation, verify the sealed login and repository head,
   record the Founder-approved exact CLEAR and grant separately from the
   worker, and verify the two independent stops can be exercised.
4. Activate once, observe one timed result and current lease lifecycle from
   an independent DB session, restart against the retained Temporal volume,
   and read back the same workflow and run. Do not repeat an uncertain
   activation; reconcile provider deployment and workflow IDs first.
5. Keep new admissions off after the test, revoke the grant, disable the
   login, and verify both services have stopped. Preserve sanitized history
   before retiring disposable compute and storage. Independently read usage
   and record what was actually billed. An eventual unattended soak needs a
   separate supported hosting and operating decision.

Tier T1 for this code, local tests and uncommitted staging. Starting metered
services or creating persistent access is T2 and requires readback of the
exact authority, cost and target before use. Rollback before activation is
discarding only the dedicated project's staged changes and reverting the
candidate commit. Keep #569 open until the hosted receipt exists.
