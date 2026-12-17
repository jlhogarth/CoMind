# RDEP-001 response integrity and controlled adversarial acceptance

Owner: existing issue592 / draft PR593. Predecessor verified head
`6664d449561aa18d51276bc6e97025c33d837f69` and hosted replay run46384928070.
No competing issue, branch, provider, schema or scheduler.

T1 reversible adapter/test hardening; T2 existing protected Test entry reads under
the existing scoped identity. L4A, Development Environment Contract, RLIB-001,
GOV-DEV-016, Research Source RunBook and CE recovery rules apply. No Production,
new grant, role, credential, paid provider or hosting activation. NCAP funding is
not used. Revert this commit to restore the prior code; preserve prior source and
consumer evidence. Existing provider disable remains the outbound stop.

## Observed defects and implementation

Malformed title types could throw an untyped exception. Prototype-named provider
types could resolve through inherited object keys. Malformed empty attachment
objects, coercible empty prices and invalid clocks were insufficiently rejected.
Canonical acquisition did not compare the stored title before binding/readback.
Bound-source replay unnecessarily attempted an UPDATE. Transport errors could
carry uncontrolled message text. Provider/cache validation was duplicated in the
proof harness and did not bound streamed response bytes centrally.

The actual acquisition boundary now validates these shapes explicitly, caps both
declared and streamed response bodies at65536 bytes and cancels oversized streams,
limits envelopes to one to three selected metadata results, and projects only DOI,
title, publisher and provider type. Full text, abstract, arbitrary URL, credential,
attachment and instruction fields are discarded. This is narrow metadata field
minimization, not general downstream prompt-injection or full-text rights acceptance.
Public provider errors are typed and sanitized. Cache verification enforces SHA-256,
the exact authorized request URL, schema and a five-minute freshness bound. Historical
durable evidence is not reclassified as a fresh provider response.

Canonical title mismatch fails before binding. Matching already-bound references
need only SELECTs; an unbound reference can still be bound and independently read
back. Concurrent or foreign bindings are not overwritten. Existing scoped policy
and source/session authority remain unchanged. The hosted new-source worker consumes
the same shared response/cache validation as the adapter, retaining the existing
absent-read barrier and original creation checkpoint.

## Validation and proof boundaries

Local build and26 focused research tests passed. The first local run caught a
fixture lacking its intended canonical title; the stricter early title check
correctly returned CANONICAL_METADATA_CONFLICT before the fixture's intended
missing-readback point. The fixture now supplies its actual synthetic title so it
still exercises READBACK_MISMATCH. Regressions additionally cover malformed metadata,
inherited type names, uncertain cost, invalid clock, malformed envelopes, extra
hostile fields, streamed size cancellation, cache tampering/destination/freshness,
sanitized errors, canonical title conflict and wholly read-only bound replay.

`rdep-adversarial-proof.mjs` is a controlled fixture campaign through the existing
protected hosted Test role. Every query is guarded SELECT and runs in a read-only
transaction. It exercises the actual module against the real captured source and
provider registry, with synthetic response/transport faults. It asserts no write
attempt, no external provider request, a valid existing-source positive control and
unchanged scoped source/session/consumer state across the campaign. The original
live producer/replacement/separate-consumer proof follows as its own steps.

Hosted acceptance is pending until actual completed job logs and independent
readback are retrieved. Do not infer success from this implemented harness.
The full private contract/matrix stays private. Narrow fixtures do not accept all
62 cases, autonomous intake, new external providers, persistent scheduling,
downstream reasoning, leased worker fencing or consumer ChatGPT collection/return.
No new financial commitment or incremental provider expense is required.
