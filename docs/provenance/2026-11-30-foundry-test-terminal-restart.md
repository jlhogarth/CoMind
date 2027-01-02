# FOUNDRY-OPS-001: terminal task and acknowledgement recovery

**Lane:** [issue #569](https://github.com/jlhogarth/CoMind/issues/569), branch
`issue-569-foundry-test-worker`, [draft PR #606](https://github.com/jlhogarth/CoMind/pull/606).
**Authority:** L4A, tier T1, isolated Development/Test under the Development Environment Contract, GOV-DEV-016 and AED-APP-002.

## Observed local acceptance

On November 30, 2026, Node 24.22.3, Temporal CLI 1.9.1 (server 1.32.0, SDK 1.25.0)
and PostgreSQL 17.10 ran the proof against a fresh loopback `comind_ci` database.
The local database applied the Foundry, lease, and RuleBook migrations and their
required base schemas. The PR workflow uses the repository's full PostgreSQL 17
pgvector-backed CI setup.

1. A one-second durable Temporal timer fired before the activity was scheduled. The
   workflow used one synthetic task, one lease attempt, a scoped C1 authorization,
   a five-minute grant and only the deterministic local lifecycle fixture adapter.
2. The governed Foundry executor recorded one allow decision each for RuleBook
   C11 (trust boundary) and C17 (tenant and project scope). One PostgreSQL transaction
   committed both decisions, the canonical claim, adapter result, execution outcome
   and fenced task finalization. The harness independently saw `done` and a
   `completed` lease while Temporal still reported the workflow running.
3. The first worker was observed exiting on `SIGKILL` before acknowledgement.
   A replacement worker handled Temporal activity attempt two on the same workflow
   execution and reconciled the stored result without another Foundry dispatch
   or duplicate RuleBook decision.
4. Independent PostgreSQL readback agreed before and after restart: epoch 1,
   one claim, one completion, one execution context, one adapter operation,
   one adapter result and one successful outcome. Temporal recorded one activity
   completion and one workflow completion.
5. CLEAR denial, missing authorization, another open lease and mismatched replay
   identity all left durable task and execution state unchanged. Both worker
   processes stopped; independent TCP probes confirmed both local service listeners closed.

[Exact local receipt](../evidence/foundry-test-terminal-restart-20261130.json):
SHA-256 `454d15c17b251fff91f6e13afc1449ca0b578c4f782fefe51d06d7d812f52948`.
The TypeScript build, four terminal-lifecycle PostgreSQL regressions, and seven
governed-runtime regressions passed.

Local setup exposed an unavailable Unix socket, SQL files inheriting the preceding
file's search path, and a Temporal Worker cache requiring two workflow pollers.
TCP-only startup, resetting the session search path between migrations, and using
two workflow pollers addressed those failures. The worker still has one activity slot.
Temporary processes were stopped and ports independently closed after each attempt.

The earlier [dedicated proof](https://github.com/jlhogarth/CoMind/actions/runs/46378219630)
passed, but [general CI](https://github.com/jlhogarth/CoMind/actions/runs/46378219581)
correctly rejected a direct Foundry kernel constructor in runtime source. The
current proof uses the existing governed executor and canonical RuleBook SQL
controls. It tests that the two decisions persist exactly once across the same
lost-acknowledgement recovery. No policy test or governance gate was weakened.

## Scope, rollback and continuation

The proof locks the disposable lease table and refuses an additional open lease
before invoking the existing generic claim. This lock is only appropriate for a
dedicated Test fixture. Recovery accepts only a complete result matching the bound
task, authority, capability and Temporal run. The in-transaction adapter is pure
synthetic work. This does not authorize executing a real provider or another
external side effect inside the transaction.

No new schema, hosted service, shared Supabase write, Production change or model request.
Revert the branch changes to remove the proof and its CI trigger; it creates no
persistent infrastructure to undo. Expected overhead is one disposable CI job,
one activity retry and a brief lock on the isolated lease table.

Keep #569 open. The next gate is one bounded hosted Test with a separately isolated
database and scoped login, exact-task claim, fresh live CLEAR facts, verified
funding ceiling and independent stop readback for both worker and Temporal service.
The one-hour liveness trial and this terminal proof do not establish a persistent
hosted worker or consumer ChatGPT wake-up.
