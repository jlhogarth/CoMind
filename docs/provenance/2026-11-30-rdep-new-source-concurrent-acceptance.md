# RDEP-001 new-source and concurrent module acceptance

Owner #592 / draft PR #593, existing branch. Base `4a616621354d5f018a9e17971841e87e3f0f0e5b`.
T1 reversible code and tests; T2 existing L4A-authorized metadata-only Test writes.
No new table, grant, credential, paid provider, scheduler or Production route. A narrow change to the existing Test insert policy supports explicit standard type while retaining unverified authority and metadata-only rights.
The new $10 NCAP authorization is not used by this research lane.

Controls: Development Environment Contract, RLIB-001 canonical source identity,
Research Source RunBook write-through capture, GOV-DEV-016 free entitlement,
AED read-before-replay, scoped role/RLS, and same-origin PR-only hosted entry.
The full private63-section contract remains private and is not replaced here.

## Source preparation and identity

A source session was opened before external lookup. Current Crossref provider row
was active/FREE_ONLY with entitlement review due December6. Official Crossref
REST API tips document bounded rows and selective fields. Bounded two- and three-result queries
for the already approved public question selected only DOI/title/publisher, then provider type for accurate taxonomy.
The first new candidate was DOI `10.21275/sr24720035729`, title Building Event-Driven
APIs with Asynchronous Messaging. Its first hosted attempt hit a real provider429;
one worker persisted before the barrier failed. The replacement candidate is
DOI `10.62973/24-032r1`, OGC SensorThings API Extension: WebSub Asynchronous
Messaging Standard, the third result of the same fixed public query. Paper claims and source quality were not assessed;
rights remain unknown, metadata only. No abstract, full text, attachment or private
question was requested. The exact provider documentation and candidate were captured
immediately in the private Research Source RunBook and PM source ledger.

Independent database preflight returned zero canonical refs and zero RDEP delivery
links for the candidate before preparation. The operator then created one governed
source/consumer link and read back the Source RunBook projection. Session key is
`RDEP-001-CROSSREF-20261130-NEW-SOURCE-CACHED`; the session was open before hosted
acceptance and is now independently verified complete/synced. This is an operator-prepared capture context, not fully unattended intake.

## Implementation and intended proof

The acquisition module requires the existing captured session and synchronized
projection before network dispatch. It reads context through the privileged query
path, validates exact candidate DOI/title/URL, requests one to three candidates only,
and binds the canonical ref through the already granted source/session columns.
A partial binding can resume; a conflicting binding is never overwritten. Failure
does not claim ingestion. Provider timeout, rate limit, authorization failure,
outage and malformed JSON have distinct no-write results. No paid fallback exists.

The new hosted harness uses the existing PR593-only entry and verified TLS Test
connection. Each query assumes only `comind_research_operator`. Two distinct Node
workers must both read the candidate absent before a local release barrier opens.
The parent performs one live verified metadata request (one bounded Retry-After-aware retry on429 at most), filters to the approved four bibliographic fields, and shares a SHA-256-verified response cache. Both then execute the actual module against the same live Test DOI without separate provider calls. The metadata-only cache bytes and digest are retained in the private session checkpoint for independent verification. One insert
and one duplicate must yield one canonical ref. A durable session checkpoint is
independently read before producer exit75. A fresh process uses the read-only canonical reuse path with zero provider requests and completes
through the existing projection/source completion trigger. A separate read-only
runner checks both the original and new source, one ref/delivery, exact bindings,
completion and the original creation/concurrency checkpoint.

A rerun must identify its prior accepted source checkpoint explicitly. Mere source
presence cannot fabricate a fresh new-source proof. Source presence without its
checkpoint remains uncertain and blocks blind replay/cleanup. No research source
is deleted to manufacture another first-insert result. Each worker is bounded to
30 seconds; barriers and provider requests have bounded waits; workflow10minutes.

## Verification and remaining acceptance

Local TypeScript build and17 focused research tests passed before hosted execution.
Syntax, full no-placeholder scan and diff checks passed. Hosted results were
retrieved from actual completed job logs and independently checked against native
Test database state. The accepted scope and preserved failure are recorded below.

The source/consumer link and human-readable projection are prepared by the operator.
This proof does not establish autonomous source projection, downstream reasoning,
persistent scheduling, a public HTTP entry, every62-case acceptance, or consumer
ChatGPT wake. #592 stays open and #593 draft until their broader gates pass.
Rollback reverts code and disables the provider for dispatch; preserve canonical
identity, captured source and durable partial checkpoints for reconciliation.

## Preserved rate-limit failure and recovery

Run46381512155 at9306f2b59f586696a2334bd5e8294268eb8fe1ec failed the new-source concurrency step: one worker returned PROVIDER_RATE_LIMITED; independent SQL found one canonical reference correctly bound afterward. No success checkpoint or consumer acceptance existed. The source was preserved, not deleted to rerun a first-insert test. The failed session retains explicit concurrentAcceptance=false. The new cached-response proof must independently create its different previously absent source. Its replacement process also reconciles the earlier source through canonical reuse and closes source-capture state while preserving originalConcurrencyAccepted=false. The original failed concurrency assertion never becomes a pass. Source capture preparation and projection readback are recorded in the canonical Research Source RunBook.

## Explicit source-kind policy

Crossref reported standard for the new candidate and journal-article for the two earlier candidates. The module now requests the type field, maps only known article types to paper and standard to the existing standard category, and rejects unsupported types. It never derives official authority from source format or publisher. Migration005 changes only the scoped Test insert predicate: same operator/provider/rights/lifecycle/authority, matching provider type required. The migration and its verification passed twice on isolated PostgreSQL17.12, allowing two valid fixtures and rejecting five type/authority/rights/provider mismatches. Database shutdown and listener closure were verified. Native Test apply and separate pg_policies/role verification then passed. A companion rollback restores the prior paper-only predicate without deleting sources. Existing security/health advisors, logs and policy were inspected; no unrelated grants/policies changed. This is T2 bounded public metadata policy, not a new login or broad delegated access.

## Observed hosted acceptance

Tested head `84a4e50c5024a19e50323ff9de0668041c963876`, tree
`3b6c34a81e134ee5f0f4748c1c56e36889c64998`. All six exact-head workflows passed.
[Run46383565010](https://github.com/jlhogarth/CoMind/actions/runs/46383565010)
completed successfully. Policy job141728239901 allowed two and rejected five
isolated PostgreSQL17 policy fixtures. Producer job141728458077 used one actual
public Crossref metadata request and two distinct module workers. Both read the
new DOI absent before the barrier release; one inserted and one replayed. Durable
checkpoint readback preceded expected exit75. Replacement canonical reuse used
zero provider calls and completed the captured session. It also recovered the
prior rate-limited source while preserving its original concurrency failure.

Separate read-only consumer job141728711950 verified exact DOI, source and PM link,
one canonical source/delivery, complete/synced session and independently recomputed
the live metadata cache digest. Native Test SQL independently confirmed all three
captured RDEP sources complete/synced with one reference and delivery per DOI.
New reference is `a42c28cb-befb-4465-b034-4afc873cf856`; consumer/source link is
`c6591fc8-b8f5-4076-b7b7-4f5a9e0afc9b`. Cache SHA-256 is
`ccdaadffcda5bf6bf20ff47040fe4ee346180cfac65bf10108e73ef6e889f95c`.
The accompanying JSONL contains actual extracted job receipts, not predicted output.

The private canonical acceptance register was created and independently read back:
all63 section headings,62 exact minimum cases and20 exact standing principles
occur once. It is linked from the Development and Research Source RunBooks.
Current bounded case states are13 Live Test verified,12 Synthetically verified,
10 Implementation in progress,24 Not implemented in this RDEP slice and3 Blocked.
These are coverage states, not62/62 accepted or a full-department completion claim.
Private contract text and detailed requirements remain outside this public repository.
