# Issue 640. Resume a certified branch in CoMind Chat

The patch is based on CHIST [PR 628](https://github.com/jlhogarth/CoMind/pull/628) at
`1638dbe5305f654294864e15818382c8ae847540`. The executable fixture loads the actual
conversation routes, core database, capture and hold operations from [PR 639](https://github.com/jlhogarth/CoMind/pull/639)
at `0681479a2212af80bc535195063805543ad801e2`. [PR 633](https://github.com/jlhogarth/CoMind/pull/633)
at `76fc726a56bbf688f640d1b15327215fedb6f1e5` supplies the trusted authenticate/lookup
boundary. Its current pinned recall enrollment cannot authorize a new branch conversation.

## Local scope

CHIST owns the viewer action, a single authenticated POST adapter and a private mapping.
The mapping's primary key consists of owner, project and canonical source JSON. It binds
one live conversation to import, archive digest, source conversation and digest, certification
instant, selected tip and topology hash. Opening always calls the accepted database reader
before looking up this mapping. Only a new user turn reaches CFR. An existing archive question
or answer is never silently submitted. The UI retains the same CFR key across an uncertain
turn save while mounted. After losing browser state, reopen and inspect the transcript before
starting a new submission. An accepted save never triggers an assistant generation.

The adapter exposes only POST /api/chist/chat. Legacy CFR handlers run on a separate
in-process Fastify instance with fixed internal routes and the same transaction. Every request
requires live owner/project authentication and a matching, active, unexpired Test enrollment.
The project and organization are resolved server-side. Capture, replay and retention stay
with CFR. The response projects message ID, role and text, and returns the certified reference.
No direct DB privileges are added to the read-only preview login.

## Reproduce the isolated proof

Use Node 24, the locked dependencies, and a disposable second worktree. From the root of
the patched CHIST checkout run:

```sh
git fetch origin issue-638-cfr-project-retention
git worktree add --detach ../cfr-640 0681479a2212af80bc535195063805543ad801e2
(cd ../cfr-640/server && npm ci && npm run build)
(cd server && npm ci)
(cd apps/operator-console && npm ci && npm run typecheck && npm test)
export CFR_ROOT="$(cd ../cfr-640 && pwd)"
node --test server/test/chist-archive-chat.test.mjs
```

The fixture installs the SQL twice, injects a mid-transaction failure and checks for
orphan rows. It discards a committed response, retries, submits overlapping requests,
opens both tips, denies mismatched requests and rechecks certification and enrollment.
It opens a new app and session with only the selection, checks exact Unicode/whitespace,
and independently joins the message to its capture event and both CFR hold receipts.
It compares raw observation/baseline digests and branch projections before and after.
PGlite serializes its PostgreSQL 17 connection. Independent backend lock contention
requires a multi-connection PostgreSQL Test check.

For browser acceptance, start the synthetic viewer on the fixture machine:

```sh
(cd apps/operator-console && VERCEL_ENV=preview NEXT_PUBLIC_CHIST_CONSOLE_TEST=enabled \
 NEXT_PUBLIC_CHIST_CHAT_TEST=enabled NEXT_PUBLIC_SUPABASE_URL=https://sbgfuanxiqepcoboxzcl.supabase.co \
 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=synthetic npm run dev -- --hostname 127.0.0.1 --port 3128)
```

In a second shell with the same CFR_ROOT, run
`CHIST_UI_FIXTURE=1 node --test server/test/chist-archive-chat.test.mjs`.
Set CHROMIUM_PATH to an installed compatible browser if needed. The browser intercepts
the fixture origin, exercises the actual Next viewer, bridges its request into the actual
handoff adapter and opens a new browser context for replay. Authentication and ingress are synthetic.

## Protected HTTPS acceptance still required

1. The protected Chat owner must supply scope for create/reopen/read and user-only append
   for an enrolled owner/project, with enabled, environment and expiry checks. Reuse the
   existing provider-verified bearer subject and server-derived project. Resolve and lock
   enrollment inside the transaction so revocation and use have a defined order.
   Never admit an inbound owner, project, database URL, service token or destination URL.
2. Mount the single adapter path behind a dedicated protected Test HTTPS origin, on the
   same origin as the history viewer. Supply a single checked-out PostgreSQL connection
   per read-committed transaction, with rollback on any exception and commit before reply.
   Pin the Test target, TLS identity and least-privilege execution surface. Verify joined
   CFR operations under the real runtime role and the independent retention sweep. Keep the
   inner app unbound and the legacy list/detail and inference routes unreachable. Enable
   the viewer flag only after these checks. Measure concurrent opens on two independent
   database connections, including rollback of the first creator.
3. From physical iPhone Safari, use the protected non-localhost link and the approved session.
   Choose a certified thread with two tips. Save one identifiable new Test turn on the
   first. Interrupt after commit, retry, reload, then reopen in a fresh authorized browser
   session. Verify one live ID, one exact new message and its immutable source. Verify a
   different ID and no leaked turn on the other tip. Exercise revocation and stale selection
   against disposable Test scope. Record sanitized identifiers and digests, matching CFR
   message/event receipts, hosted revision and unchanged archive digest in the RunBook.
4. Roll back by disabling the viewer flag and unmounting the handoff. Preserve live turns,
   mappings and CFR evidence. GOV-001 T2 for hosted writes, AC-6 and AU-9/AU-11.
   Local execution uses synthetic data and zero inference. Hosted latency and spend are unmeasured.

## Local acceptance record

The isolated database/API fixture passed, including immutable mapping enforcement, source
revocation, and exact message, event and retention readback. The 390 × 844 Chromium fixture
passed through the Next history viewer and recovered its saved turn in a second browser
context. The console TypeScript check and all 155 existing tests passed. The installed system
Chromium launcher lacked its executable, so the fixture used a separately installed headless
Chromium binary. No disposable identity, archive text or test turn was sent to a hosted service.

## Protected Test runtime adapter

The Node host uses `createProtectedArchiveChat` from `server/lib/chist-protected-runtime.mjs`
with the compatible CFR conversation registrar from #639. Mount only POST
`/api/chist/chat` on the HTTPS origin that serves the history viewer. Keep the
inner CFR instance private. The host must close the adapter on shutdown.

The adapter requires `CHIST_CHAT_TEST=enabled`, `CHIST_CHAT_TEST_ORIGIN`,
`CHIST_CHAT_TEST_OWNER_ID`, `CHIST_CHAT_TEST_EXPIRES_AT`,
`CHIST_CHAT_TEST_SUPABASE_KEY` (publishable), `CHIST_CHAT_TEST_DATABASE_URL`
and `CHIST_CHAT_TEST_DATABASE_CA`. It validates the bearer with canonical Test
Supabase Auth, requires the exact enrolled owner and project, and re-reads
the certified owner binding and selection in the PostgreSQL transaction.
The deployment-side expiration bounds the configured owner; disable ingress to
revoke immediately. The adapter refuses elevated or role-assuming logins.
The named login is a requirement, with permissions and credentials to be
provisioned and independently verified before mounting the endpoint.

The local adapter test exercises anonymous and wrong-owner denial, restricted
database identity checks, rollback, and valid save, replay, reopen and held
record readback through the real CFR route using synthetic identity and
PGlite. Hosting requires the same-origin ingress, restricted credentials and
a branch that includes compatible CFR code. Provider authentication, native
database-role privileges and physical Safari require hosted acceptance.
