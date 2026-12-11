# GAM-001 Living Documents | Development/Test checkpoint

Issue #588. This is a local L1 proof and reusable manifest contract, not a hosted service or a public release. Run from the repository root: `python -m unittest discover -s living_documents -p 'test_*.py' -v`.

## Decision and boundaries

CoMind's custom builds are the default for presentations. Living Documents manages approved sources and audience editions, and DocuForge owns durable export and archive readback. Gamma can inform layout ideas or provide an occasional manual prototype with approved public material through verified no-cost capabilities. The core workflow and release gates run independently of Gamma.

The stable identity `comind.public.platform-overview` belongs to CoMind, independent of renderer. Its source is the public repository README at the recorded revision and SHA-256; only the explicitly approved platform overview sentence is rendered. The manifest contains classification, audiences, disclosure, source revision, structure, style and template versions, renderers, approval and verification, cache, freshness, and snapshot policies. The local engine checks caller-supplied reader permissions before it reads bytes, verifies the source digest on every request, partitions cache by reader and scope revision, and keeps immutable snapshots separate from cache. Authenticated production identity and authorization resolution must be supplied by CoMind's existing auth service before this engine is ever hosted. A caller-controlled `Reader` is not proof of authentication.

The Test manifest now contains distinct strategic, technical and public copy. Each edition retains the same approved source excerpt, with optional source inspection at greater depth. The copy is curated in the manifest and rendered locally. The `L0` manifest permission names reuse as an architectural mode; this implementation runs `L1` only. L2 provider composition, streaming, section regeneration, translation, export through DocuForge, signed record retention, and L3 Gamma are unbound. Do not expose this demonstration as a live Reading Room feature.

## Capability and cost reconciliation

| Capability | Verified observation | Decision or remaining proof |
| --- | --- | --- |
| Responses API / Structured Outputs / streaming | Official OpenAI documentation supports these operations; existing CoMind server uses Responses API with `store: false` and governed egress. | Bind L2 only through existing authorization and paid pre-dispatch gate, then validate structured response against approved excerpts and disclosure policy. No API call in this slice. |
| File Search | Requires a populated vector store and uploads. | Existing retrieval is preferable for this one-source proof. Evaluate storage, permission isolation and billability before indexing. |
| Apps SDK and MCP | Documented integration surfaces; no CoMind live Reading Room app binding established. | Verify actual app entitlement, identity, tool permissions and mobile behavior before UI work. |
| DocuForge / Drive | Existing format registry, package manifest and authenticated binary readback workflow in `docuforge/`. | Reuse for approved permanent exports, with private destination and original byte receipts. Local snapshot verifies only local readback. |
| Gamma | Connected plugin reports **560 credits** on November 26, 2026. Workspace has no CoMind template matching search; current default theme is automatic. Gamma API generation is asynchronous and credit metered; API edit support is narrower than the ChatGPT plugin's edit operation. | The earlier optional three-card Gamma test consumed 29 credits. For a future optional experiment, verify the operation's cost and sharing before use. Native release acceptance runs independently of Gamma. |
| Supabase / Cloudflare / Reading Room / AED | Existing infrastructure and CoMind execution lanes; no hosted GAM binding verified. | Reuse only after an ownership and security review; no new project, migration, Worker or scheduled job. |
| Compute Router / FinOps / FlowOps | Pure router in `server/src/compute-router.ts` covers LOCAL and API routes; AGENTS.md says not globally bound to provider dispatch. | L0 then L1 are adequate here. Require pre-dispatch binding and authoritative meter receipts before L2/L3. Local events record hits, misses, denials and snapshots; no claim of live financial reconciliation. |

## Security and quality gates before live integration

Resolve verified identity, current policy, source allowlist and classification before retrieval, cache access or provider transmission. Keep public generation on separately approved public-safe sources. A reader's requested depth cannot enlarge permission. Treat L2/L3 output as unverified until factual and disclosure checks complete. Segment cached output by identity, auth revision, source digest and policy/style/template versions; for revocations, reject before cache lookup and remove persisted caches in a future hosted adapter. For an L2 context question, limit the provider payload to authorized source excerpts; test prompt injection and synthetic restricted markers. Keep contract, signed and audit records immutable and snapshot exact exported bytes when required.

## Evidence and continuation

November 26 local run: three focused tests passed, using a synthetic protected marker. The tests exercised three L1 views, repeat hit, subject partition, source mutation failure and renewed revision, policy/auth version separation, rejected protected retrieval, explicit snapshot and SHA-256 readback. The local L1 proof consumed no provider credits; a separate explicit Gamma test consumed 29 credits. L1 runtime is local and not a hosted latency measurement. Mobile usability, AI explanations, API costs, Gamma private ACL readback and Drive archival remain unverified. Rollback: close draft PR and delete the isolated feature branch; no deployed resources or data migrations were created.

Next checkpoint: identify the Reading Room owner and surface, bind existing identity and retrieval controls to this manifest, and verify three tailored editions from approved sources against the CoMind Style Guide. Exercise mobile reading, revocation, and source drift. Reuse DocuForge to verify native export bytes and private archive readback. An explicit L2 request can use the existing Compute Router admission path once its required authority is verified. Record any separately selected Gamma experiment and its measured cost in the Development RunBook.

Sources consulted: https://developers.openai.com/api/reference/responses/overview ; https://developers.openai.com/api/docs/guides/structured-outputs ; https://developers.openai.com/api/docs/guides/streaming-responses ; https://developers.openai.com/api/docs/guides/tools-file-search ; https://developers.gamma.app/docs/get-access ; https://developers.gamma.app/reference/common-feature-requests ; https://developers.gamma.app/guides ; Google Drive CoMind Style Guide v1.0.2 (file `1gmagPYMWwB5yYrK5ZBQCuObqKCQPh9Ae`). The separate September Style Guide PDF is an engineering policy with version 1.0, not evidence of a replacement visual palette. Readback into the Research Source RunBook remains a separate integration checkpoint.

## Measured Gamma proof and renderer selection

On November 26, 2026, Joseph explicitly requested a real credit burn test. The connected balance was 560. Gamma completed generation `gen_jPH8024Z8NKt9vUYLfPHv`: three cards, lite quality, no AI images, preserve-text mode, approved public README excerpt only, Basic Light theme and requested `externalAccess=noAccess`, `workspaceAccess=noAccess`. Gamma reported **29 credits deducted**, **531 remaining**; an independent balance check also reported 531. Metadata timestamps span 23:18:33.937Z to 23:19:18.126Z, about 44.2 seconds. Content readback confirms the exact approved sentence on each of the three cards, but does not establish mobile layout quality or provider ACL state. The result is https://gamma.app/docs/CoMind-Living-Documents-GAM-001-Credit-Proof-em3rxououc70i0i . No credit purchase was made. This 29-credit observation is specific to this action and is not a per-card tariff or a reliable upper bound for future work. The selected theme did not establish a reusable branded master theme.

Selection contract for the hosted implementation follows existing authorization for identity, classification and source packages. Use L0 to reuse a current authorized representation, L1 for native deterministic composition and L2 for explicit contextual requests admitted through CoMind's provider controls. Gamma stays available as a separate manual option. Its access, credits and output receipts apply only to that optional work.

## November 29 Current Development Sprint integrity checkpoint

The L1 renderer now copies the input manifest and isolates cached data from returned representations, including nested source revisions on cache hits. The cache key covers the full manifest digest, so a reviewed content or structure change cannot reuse an earlier entry merely because a policy version was unchanged. Snapshot writes also verify the representation's content digest.

Five local deterministic tests passed. New adversarial cases mutate the first returned result and a cached-hit result, reject a poisoned snapshot before creating its file, verify that external manifest mutation does not alter an existing renderer, and require a new cache entry after an internal manifest content change. A dedicated read-only CI workflow runs these tests from the PR source commit with no provider credentials or inference.

Each representation and snapshot receipt also carries the manifest digest. Snapshot creation rejects a representation from a superseded manifest even when source bytes have not changed, preventing an old rendering from acquiring new policy or style provenance.

This remains a local L1 proof. Live identity, Gamma ACL verification, genuinely different audience content, L2 explanation, settlement and hosted acceptance remain open. No Gamma request or credit consumption occurred in this slice. Reversal is a source revert; no published document or snapshot was changed.

## Native audience editions

One Test manifest renders a strategic continuity and governance summary, a technical platform summary, and a public explanation. Each edition retains the same approved source excerpt and its own content hash. The reader must be allowed to read every source classification before retrieval. Six local tests passed, including mixed classification denial, audience separation, snapshot digest readback, and source and manifest drift. Hosted identity, mobile reading, and the archive workflow remain distinct acceptance steps. Rollback is a source revert.
