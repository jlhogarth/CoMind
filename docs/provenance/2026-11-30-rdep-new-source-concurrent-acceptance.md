# RDEP-001 new-source and concurrent module acceptance

Owner #592 / draft PR #593, existing branch. Base `4a616621354d5f018a9e17971841e87e3f0f0e5b`.
T1 reversible code and tests; T2 existing L4A-authorized metadata-only Test writes.
No new schema, grant, credential, paid provider, scheduler or Production route.
The new $10 NCAP authorization is not used by this research lane.

Controls: Development Environment Contract, RLIB-001 canonical source identity,
Research Source RunBook write-through capture, GOV-DEV-016 free entitlement,
AED read-before-replay, scoped role/RLS, and same-origin PR-only hosted entry.
The full private63-section contract remains private and is not replaced here.

## Source preparation and identity

A source session was opened before external lookup. Current Crossref provider row
was active/FREE_ONLY with entitlement review due December6. Official Crossref
REST API tips document bounded rows and selective fields. One two-result query
for the already approved public question selected only DOI/title/publisher.
The second candidate was DOI `10.21275/sr24720035729`, title Building Event-Driven
APIs with Asynchronous Messaging. Paper claims and source quality were not assessed;
rights remain unknown, metadata only. No abstract, full text, attachment or private
question was requested. The exact provider documentation and candidate were captured
immediately in the private Research Source RunBook and PM source ledger.

Independent database preflight returned zero canonical refs and zero RDEP delivery
links for the candidate before preparation. The operator then created one governed
source/consumer link and read back the Source RunBook projection. Session key is
`RDEP-001-CROSSREF-20261130-NEW-SOURCE`; the session remains open pending hosted
acceptance. This is an operator-prepared capture context, not fully unattended intake.

## Implementation and intended proof

The acquisition module requires the existing captured session and synchronized
projection before network dispatch. It reads context through the privileged query
path, validates exact candidate DOI/title/URL, requests one or two candidates only,
and binds the canonical ref through the already granted source/session columns.
A partial binding can resume; a conflicting binding is never overwritten. Failure
does not claim ingestion. Provider timeout, rate limit, authorization failure,
outage and malformed JSON have distinct no-write results. No paid fallback exists.

The new hosted harness uses the existing PR593-only entry and verified TLS Test
connection. Each query assumes only `comind_research_operator`. Two distinct Node
workers must both read the candidate absent before a local release barrier opens.
Both then execute the actual module against the same live Test DOI. One insert
and one duplicate must yield one canonical ref. A durable session checkpoint is
independently read before producer exit75. A fresh process replays and completes
through the existing projection/source completion trigger. A separate read-only
runner checks both the original and new source, one ref/delivery, exact bindings,
completion and the original creation/concurrency checkpoint.

A rerun must identify its prior accepted source checkpoint explicitly. Mere source
presence cannot fabricate a fresh new-source proof. Source presence without its
checkpoint remains uncertain and blocks blind replay/cleanup. No research source
is deleted to manufacture another first-insert result. Each worker is bounded to
30 seconds; barriers and provider requests have bounded waits; workflow10minutes.

## Verification and remaining acceptance

Local TypeScript build and14 focused research tests passed before hosted execution.
Syntax, full no-placeholder scan and diff checks passed. Hosted results must be
retrieved from actual run/job logs and independent database readback before any
live-acceptance claim. This file describes implemented assertions, not a prediction
that they pass. Preserve failures and recovery in the canonical journal.

The source/consumer link and human-readable projection are prepared by the operator.
This proof does not establish autonomous source projection, downstream reasoning,
persistent scheduling, a public HTTP entry, every62-case acceptance, or consumer
ChatGPT wake. #592 stays open and #593 draft until their broader gates pass.
Rollback reverts code and disables the provider for dispatch; preserve canonical
identity, captured source and durable partial checkpoints for reconciliation.
