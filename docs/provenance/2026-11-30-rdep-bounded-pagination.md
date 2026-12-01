# RDEP-001 bounded public cursor pagination

Existing issue592 / draft PR593. Predecessor tested head
`06ce61ac388b5c15bd73d0d09e8be20162417b64`, tree
`95f2f894cba8c4db10e2bda356fe8314dee90e59`, all six workflows passed.
Canonical CE capsule root4fb52798-d793-47e3-bd60-2d687fb84cdc is the recovery baseline.

T1 reversible code/isolated tests; T2 existing scoped Test session/evidence writes
and native documentation capture under L4A. Development Environment Contract,
GOV-DEV-016, Research Source RunBook, RLIB-001, URSC-001 and CE apply. No new table,
grant, credential, principal, host, paid provider, scheduler or Production route.
NCAP's separate financial envelope is not used.

## Source and bounds

The existing Research session API opened
`RDEP-001-CROSSREF-PAGES-20261130` before external lookup. Official Crossref
[Tips and tricks](https://www.crossref.org/documentation/retrieve-metadata/rest-api/tips-for-using-the-crossref-rest-api/)
was inspected and immediately captured in PM and the Research Source RunBook.
It describes an initial cursor and the returned continuation cursor, selective
fields and small result counts. An alternate documentation URL returned404;
no behavior was inferred from it. A native function call created the source link;
an UPDATE in that same statement did not see the inserted row. Independent lookup
found the exact link, then a separate scoped update set its existing producer
metadata without re-registering or duplicating it. Actual projection text was
read back before the request-capture context was marked synchronized.

This campaign allows two pages of two journal-article metadata records for the already authorized
fixed public question. The documented type filter avoids silently discarding other
provider kinds that this bounded campaign has not accepted. The provider remains current verified FREE_ONLY/zero cost.
Each new page revalidates that authority; a continuation cursor is opaque encoded
query data on the same endpoint. No caller question, endpoint, limit or budget can
override the campaign. Each GET has an eight-second timeout, bounded response
bytes, no redirects and no automatic retry/paid fallback. A five-minute local
cursor freshness bound blocks blind old-cursor restart. Exhaustion ends discovery;
this test still requires two actual nonempty pages to claim its particular result.

## Durable operation

The module reuses the bounded reader and metadata projection. Only DOI/title/
publisher/type are retained alongside operational cursor/time/producer provenance.
Frames and SHA-256 digests live in existing session notes. The compare-and-swap
write preserves unrelated notes and rejects stale writers. Independent readback
must confirm exact checkpoint content before success. JSONB key ordering is not
mistaken for data drift. Page persistence marks projection pending and keeps the
session open. Source ingestion acceptance remains explicitly false.

A fresh producer process must consume the saved first-page cursor. A completed
checkpoint replays without external execution, including after provider revocation.
An uncertain committed write is read back before the next page, never blindly
repeated. Typed provider/storage/checksum/capture/stale-cursor failures preserve
the accepted prior page. Existing hosted serialization bounds concurrent runs;
this is not Foundry fencing or a persistent-worker acceptance claim.

## Verification and limits

Focused local tests cover two pages, authority/capture refusal, provider suspension,
stale/tampered cursor state, lost write response after commit, rate limit, missing
cursor, no-progress response, terminal short/empty pages, opaque cursor encoding,
JSONB reordering and stale-write rejection. The protected hosted harness adds an
expected exit75 after first-page durable readback, replacement continuation and a
separate read-only consumer. That consumer independently recomputes frame digests,
checks URL/cursor lineage and field shape, and counts four distinct metadata DOIs.
Actual completed logs and native state must be retrieved before live acceptance.

Discovered metadata is not canonical source ingestion, scientific evaluation,
full-text acquisition, complete search results, provider fallback or unattended
source projection. Native source capture/projection remains operator-prepared.
After live discovery, capture source references, write/read the Source RunBook
projection, then complete the source-capture session through existing controls.
Preserve original canonical source bindings and reuse existing sources rather
than overwriting old session provenance. Full63/62/20 contract acceptance remains
open. Roll back code to the predecessor; disable provider dispatch to stop new
GETs; retain page/source/failure evidence and immutable capsule lineage.

## Observed result and relevance recovery

Run46395570031 at `e31e2973f9c0776093449e095e9be3406ec6f495` passed all six
workflows. Producer141768851459 committed the first actual page, exited75 and
resumed the second page with one provider request per phase. Separate consumer
141769108757 independently acknowledged two pages/four unique metadata DOIs and
both original digests. Native readback confirmed the exact stored pages.

The four titles were medical recovery/sepsis papers unrelated to the intended
agent/workflow research. No new canonical research reference was inserted.
Technical pagination remains accepted; useful-topic/scientific acceptance does
not follow. The exact frames remain preserved. Native session disposition marks
the batch not eligible for ingestion, with usefulResearchAccepted=false.

The response now receives an explicit conservative title-cue screen bound to the
original page digests and current producer identity. Generic clinical recovery or
drug-agent words do not count as workflow/messaging/AI-agent cues. Even a positive
cue only nominates further review: automaticIngestionAllowed=false and zero
verifiedScientificClaims always remain explicit. The separate consumer verifies
the exact assessment/checkpoint binding. Two regressions cover off-topic medical
titles and technical-title candidates without granting ingestion or scientific
authority. This is a relevance screen, not full GER/evidence-quality acceptance.

Current official Crossref documentation must govern any later query refinement.
The older official GitHub README declares itself deprecated; no unverified
query.title or sorting behavior is enabled by this increment. Preserve the
off-topic result rather than reclassifying or deleting it to make a proof pass.
