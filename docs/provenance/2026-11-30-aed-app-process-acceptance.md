# AED-APP process acceptance and issue reconciliation

Objective: execute Joseph's November 30 instruction to create a process test and
close accepted work. Owning registry #598; shared protocol #596. Development/Test
authority L4A, T1 isolated code/proof, T2 project documentation and issue lifecycle.
Base main: `dea9b527fd352e0714fd51dac7cdf846fadee7a3`.

## Boundaries and controls

Existing controls: Development Environment Contract v1.6, CE recovery/readback,
AED-APP-001 planner, AED-APP-002 acceptance registry, DRB lifecycle ledger and
canonical `record_runbook_event`. No new queue, registry authority, scheduler,
grant, credential, provider model request or Production resource. The new test
does not modify DRB worker behavior or activate the staged Railway service.
Existing runtime owners retain #592, #489/#491, #569, #555, #542, #584 and #586.
No standards certification or universal automation is claimed.

## Source reconciliation

Read current AGENTS, CE contract, canonical Development RunBook, Sprint version22,
RDEP first-build version5, exact relevant PR heads and the full private Research
Department contract. Contract sections1-63, all seven parts, section54 tests and
20 standing principles are present. Full mandatory acceptance is still separate
from the bounded public-Crossref proof. Private contract text is not republished.

Authenticated Cloudflare API currently lists four deployed scripts. Railway
inventory has the existing Test return API and Postgres online and no persistent
Foundry worker. Public HTTPS `/live`=200 and `/ready`=503
`usable_principal_unavailable` correctly reflect the expired Test principals.
Acceptance environment still has undeployed RunBook staging and staged CBE create.
The no-change patch still appears in environment pendingWork; it is not an unapplied
source change. Current GER READY preview is `dpl_6LYfPAwofwgsuBUrBdjzweeqQte3`.
The RunBook states DRB preflight and scheduler switch are enabled; independent first
schedule/Console acceptance remains with its owner. No duplicate run was started.
Personal consumer unattended source-method authorization remains unverified in the
latest canonical source review. No further consumer capture or send was attempted.

## Executed verification

TypeScript build and 28 focused deterministic tests passed. The real separate-process
proof passed on isolated local PostgreSQL17.12. A producer committed and exited75.
A different process reconciled the existing receipt before any write. PostgreSQL
reported two distinct waiting writers on the actual canonical receipt lock; after
release both got one event. A verified-unapplied retry completed. Platform-required
and unavailable-client cases made no affected write while two independent tasks
completed. A separate consumer process found exactly five expected events, primary
count1, concurrent count1, blocked count0, and no model requests. All eight child
processes exited. The PostgreSQL listener on port37139 was independently closed
after shutdown. Permanent synthetic JSONL is committed in docs/evidence.

Preserved failed attempts: initial embedded-Postgres startup could not create a Unix
socket in the execution environment. The verified workaround disables Unix sockets
and binds loopback TCP only; startup and shutdown then passed. The first concurrent
test merely started two workers and one arrived late. It was strengthened to require
two observed lock waiters before release, then passed. The new source-access negative
initially stopped at the earlier missing-evidence guard; its synthetic fixture was
completed so the intended unverified-source rejection is now exercised. Hosted policy initially rejected two example-domain fixture strings; reserved .invalid negative-test names replace them without weakening the gate. No live
provider failure or real user approval was manufactured.

The hosted exact-head PostgreSQL proof and all required CI must pass before merge.
Hosted run/job readback belongs in the issue and canonical RunBook; local success
must never be relabeled as hosted acceptance.

## State and continuation capsule

Predecessor: `CBE-OBS-001-MERGE-20261130-01` in canonical RunBook.
This immutable successor covers the cross-cutting process/registry slice only.
Effects: new isolated proof and stronger inventory gate; no live resource mutation.
Registry:16 routes, five narrow scenarios, zero automated, explicit blockers for
every unaccepted route. Confidence verified for executed local checks and provider
inventory, mixed for owner-reported scheduler activation, unaccepted for full live
automatic recovery. Recovery state partial until exact-head CI and merge readback.

After CI, reconcile #596 against its written shared first-build acceptance and #598
against its written receipt-or-precise-blocker completion. Do not close live owner
issues whose mandatory gates remain. RDEP #592 still needs full62-test acceptance;
CBE #489/#491 needs supported source/actuator, genuine current origin/progress and
witnessed consumer delivery; #569 needs hosted canonical completion/soak/stop;
#555 awaits real schedule/Console; #542 awaits protected ingestion/recovery;
#584 awaits unrelated-account/security acceptance; #586 awaits SDK cleanup/cost.
The last completed NOTEBOOK turn must not be used as a fabricated stall.

Rollback: revert this PR, retain canonical/project and append-only evidence. Proof
targets are bounded to dedicated loopback PostgreSQL17 and each child has a30-second
timeout. CI timeout is10minutes. The proof creates no resident host, new billable
service, security exception, or financial commitment; invoice readback is not claimed.
