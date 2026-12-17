# CBE-OBS-001: operator observation receipts

Owner: #610, child of #491 / PR #577, coordination #598.
Base: `5859158dbceb69aa80e206c19003603d93db4f02`.

## Scope and authority

T1 reversible code and isolated validation; T2 operator-assisted Test metadata
writes under existing L4A. The recorder reuses MP-007's exact conversation binding,
its advisory lock, and the private append-only RunBook event writer. It changes no
schema, credentials, grants, deployment, scheduler, consent or Production service.
Control traceability: existing MP-007 identity binding, AED exact-thread stall
correlation, CE recovery/readback, and Development Environment Contract v1.6.
These are implemented CoMind controls, not certification claims.

`server/scripts/cbe-record-thread-observation.mjs` accepts strict non-transcript
metadata and writes only `visible_thread_readback` as an agent verification event.
It never supplies human origin, observer approval, expected progress, current lane
state or CLEAR. `operatorCapture.unattendedCollector=false` is deliberate.
A JSON source/reader label is provenance metadata, not authentication proof. The
invoking operator must already have authenticated browser and database access and
retain the actual observation evidence. Do not expose this compiler as a public API.

## Execution and recovery

Capture the current registered path, visible current message IDs and state. Use a
runtime UUID as captureId, retain it across retries, and provide an evidence ref of
the form `cua:thread-observation:<capture UUID>`. The exact input is private.
Without stable IDs use state unavailable, null identities, and a typed reason.
No conversation text, tokens or session data belong in the input or public evidence.

From `server`, `node scripts/cbe-record-thread-observation.mjs --sql <private-input.json>`
compiles the exact transaction for the authenticated SQL connector. `--readback-sql`
compiles a separate independent query. `--record` instead uses the existing scoped
operator connection supplied as `CBE_OBSERVATION_DATABASE_URL` and opens a second
connection for payload/identity readback. It does not create or discover credentials.

The transaction takes the canonical binding lock and receipt lock, resolves the
current binding, detects duplicate receipts and conflicting replay, and rejects
new captures older than 15 minutes or in the future. Exact replay can retrieve an
older receipt; it never refreshes its observation time. Binding changes reject even
replay. A lost acknowledgment requires independent readback before retry. Unknown
effects remain uncertain. SQL JSON is base64 encoded to avoid delimiter injection.

## Verification and acceptance boundary

Local TypeScript build and 33 focused tests passed, including the actual canonical
RunBook writer extracted unchanged into an isolated PGlite database. SQL cases cover
discarded acknowledgment, exact replay, conflicting replay, wrong binding, rebind,
future/stale captures, unavailable identity and unchanged lane status. Readback
rejects altered payloads. Existing handoff, dispatch and correlation tests pass.
The hosted workflow adds PostgreSQL 17 with two independent concurrent same-source
writers; hosted results and live operator evidence are recorded in the issue/PR and
canonical journal after execution, not presumed here.

Rollback: revert this child PR, disable use of the recorder, retain append-only
evidence. No data deletion is needed. Expected overhead is one bounded transaction,
two advisory locks and one independent read; ten-second statement and five-second
lock limits. No inference calls or new paid resource. Existing authenticated reader
access and current MP-007 binding remain dependencies.

Continuation: finish hosted verification, capture a fresh registered conversation,
execute one metadata transaction, independently read it back, replay the same
capture and verify one event. Do not create a stall or send a wake. An unattended
trusted collector, genuine current human-origin progress checkpoint and witnessed
end-to-end recovery remain separate acceptance requirements.
