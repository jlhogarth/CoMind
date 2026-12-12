# DFG-003 release readiness checkpoint

Issue: [#621](https://github.com/jlhogarth/CoMind/issues/621)
Branch: `issue-621-dfg-003-production-readiness`
Base: `a62415ccfd2f04b3d6f73045e38ad05f51234ce9`
Scope: Test release candidate and final approval package. Production remains untouched.

## Established evidence

- DFG-001 #534 / PR #557 and DFG-002 #562 / PR #563 are merged and closed.
- DFG-002's documented live Test acceptance used request
  `dfg2-live-20261120-binary`, a single persistent private SQLite state, an
  interrupted first DOCX create, same-request resume, three independent
  authenticated readbacks and hashes, one file per exact filename, and stable
  receipt replay. Its evidence remains the prior Test baseline, not a live run
  of the DFG-003 candidate.
- The DFG-003 code adds bounded retries for safe Drive reads and preassigned-ID
  creates, restrictive local state-file permissions, and integrity-checked
  SQLite backup/restore. Reservation and non-idempotent writes are not retried.
- The local DFG suite passes all 35 tests, including process interruption and
  resume, Drive retry boundaries, backup integrity, restore digest, active
  publisher exclusion, private permissions, symlink rejection, and candidate
  lane provenance.
- The DFG GitHub workflow completed on commit
  `54a08b17c025b12036610b672e04094f7daca030`, including tests and a pinned
  dependency audit that reported no known vulnerabilities. That run will be
  superseded by the newest candidate commit after the additional lane-key test.
- A local generated DOCX and four-page tagged PDF passed content and metadata
  verification with Python 3.12.14, python-docx 1.2.0, pypdf 6.21.4, and
  LibreOfficeDev 26.8.0.0.alpha0. The alpha converter is disclosed and is not a
  Production toolchain recommendation.
- `pip check`, `python scripts/check_no_placeholders.py .`, and `git diff --check`
  pass.

## Not established yet

- Exact-head full CI and required independent review for the latest candidate
  commit.
- The bounded live Test harness against the candidate code. The current
  execution environment has no `DOCUFORGE_DRIVE_ACCESS_TOKEN`, approved Test
  folder binding, state directory, request ID, or source JSON. The successful
  DFG-002 live run is not being represented as this candidate's live test.
- An approved data retention duration, encrypted backup destination, scheduled
  backup, tested recovery host, remote deletion evidence, or operator alerting.
- A production runtime, production credentials/destination, deployment,
  availability target, or Production security review.

## Next executable actions

1. Complete the candidate PR on #621's existing branch and inspect exact-head
   checks and review feedback. Fix any failures on that same branch.
2. Run `live_interruption_test.py` with an approved private Test folder and
   short-lived injected human OAuth access token; use a fresh request ID and
   private persistent state. Reconcile Drive IDs, metadata, hashes, exact-name
   counts and receipt before recording PASS. The current environment lacks the
   required binding, so this action is blocked pending an approved Test host or
   session that supplies it.
3. Decide retention and encrypted backup handling for Production data; validate
   a recovery host and deletion evidence. These are approval/design items, not
   safe assumptions to encode in the Test code.
4. Present the reviewed release candidate, verified evidence, known limits,
   and any remaining work to Joseph for a separate Production decision.

## Production approval checklist

- [ ] Candidate PR merged after exact-head checks and independent review.
- [ ] Candidate-code live Test interruption/resume acceptance passes with
  authenticated Drive evidence.
- [ ] Retention duration, encryption at rest, access, restore host, deletion,
  backup schedule, and evidence ownership are explicitly approved and tested.
- [ ] Production runtime, credentials, destination, monitoring, availability,
  incident response, and rollback are separately reviewed and approved.
- [ ] Joseph gives explicit C4/Production authorization before any Production
  mutation.

Passing this checklist prepares a decision. It does not itself authorize or
perform a Production deployment.

## Signed operational input in Test

The publisher preserves a verified decision. It does not issue an approval.
Before rendering, independently reconcile the single GER event, its payload
digest, reviewer, case, authority at decision time and source revision. Check
current publication permission separately. Stop on revocation or mismatch.
Keep case data and credential material out of Git.

Use the existing sectioned source with Table of contents and Index. For a
signed decision, omit the foundation format table. Include every value of
the top-level `signed_review` object as visible text in the document.
The object contains `case_id`, `case_digest`, `receipt_id`, `receipt_digest`,
`source_receipt_id`, `source_digest`, `source_revision`, `authority_ref`,
`decided_at` with timezone and `disposition` (revise or defer). Supply the
independently approved SHA-256 of the entire source file through the trusted
runner setting `DFG_REVIEWED_SOURCE_SHA256` and set `DFG_WORK_KEY` to
`DFG-003`. Never derive the trusted pin from unverified incoming bytes.
A source hash is an integrity check, not proof of a signature.

Use the existing live interruption entrypoint only with a fresh request,
approved private destination, scoped token and persistent state. Preserve
the same source bytes, pin, lane, request and state on recovery. If the
interruption harness has already registered the operation, reconcile its
reserved IDs before resuming through the publisher. Independently compare
the downloaded JSON signed_review and source hash to the reviewed input,
then verify both downloaded binaries and their private permissions.

## Test publisher readiness and cost controls

The GitHub CoMind Test variable DFG_TEST_PUBLISHER_POLICY contains nonsecret
limits only. GitHub variables are not automatically exported to a local process.
Use the exact reviewed value in an approved isolated runner. Never give a
pull request job a user credential. The preflight requires the operator's
short-lived Drive token via DOCUFORGE_DRIVE_ACCESS_TOKEN, the existing private
DOCUFORGE_TEST_FOLDER_ID and a private absolute DFG_STATE_DIR on retained
storage. The token must come from approved secret custody on each worker start.
Do not put it in a workflow artifact, log, ChatGPT message or state file.

Run python docuforge/publisher_preflight.py once. Retain the printed state ID
outside the worker. On replacement, pass --resume with that ID on the same
mount. Reconcile the private preflight.sqlite3 binding and probe records on
lost output. Pending attempts count toward the cap. Never delete state to
reset a cap. The four-check limit applies per UTC day per retained database,
with up to three HTTP attempts per metadata check. An absent prior mount
must stop replacement. A passing folder probe does not verify renewal.
Verify another authenticated probe after expiry using a newly brokered token.

This policy allows no publication, expires at 20:00 UTC on December 12, 2026,
and permits no incremental spending. The file and byte limits are proposed
ceilings for a later publisher, not an authorization. Both existing publisher
entrypoints reject a bound preflight policy. Existing manual paths outside
that environment are unchanged. No automatic dispatch or perpetual host is
enabled. The state database counts attempts, not vendor charges. Reconcile
provider usage, invoice and storage deltas against zero incremental USD before
renewal. If charges appear or paid spillover cannot be excluded, stop, preserve
the evidence and resolve the variance before resuming. Never assume a missing
billing record means zero. Roll back by stopping the probe and reverting the
change, retaining its private ledger and reconciling the variable before removal.

### Renewable Test preflight

Only the isolated, reviewed Test worker may use --renew-google. Bind the exact
preflight policy, approved folder and retained private directory as above.
Initialize the operator-owned directory with mode 0700 on the mounted volume
only for a reconciled first start. Never initialize replacement state.
Keep DFG_GOOGLE_CLIENT_ID, DFG_GOOGLE_CLIENT_SECRET and DFG_GOOGLE_REFRESH_TOKEN
in sealed service-only runtime variables. Never inject these into PR builds,
a shared workspace, local checkout or deployment logs. Do not bind a static
access token alongside them. No secrets are required by CI.

Use a dedicated Google client and owner consent with offline access and only
https://www.googleapis.com/auth/drive.file. Select the approved folder with
the same app via Google Picker. Reject broader grants. External OAuth apps in
Testing may require reconsent after seven days. Verify the grant's actual
lifetime before declaring unattended availability. Keep the service disabled
until trusted deployment, secure custody and the spending ceiling are proven.

Run python docuforge/publisher_preflight.py --renew-google for the first probe.
Retain the state ID and time of completion in the private RunBook. After the
returned access token lifetime, start a replacement on the same volume with
--renew-google and --resume followed by that state ID. Require reopened true,
a new probe ID, verified owner-private folder and publication_allowed false.
The worker requests one token per probe after counting the attempt. It does
not schedule itself, print tokens or persist them. Stop and reconcile on
renewal_blocked or a lost response. For invalid_grant verify revocation and
expiry before reconsent. For invalid_client check the client pairing. Do not
retry a possible grant rotation automatically. Revoke the dedicated grant
and stop the worker to withdraw access, retaining the private ledger.

### Authorization service pilot

Use authorization_service.py as a one-shot command inside the trusted runner.
It makes the configured folder check on behalf of its caller and returns no
credential. It has no network listener. Only DFG-003 Test is registered.
The lane label selects policy and does not authenticate the caller. Isolate
worker identities, mounts and sealed grants outside the process. Never give
another lane access to this worker or its environment.

Run python docuforge/authorization_service.py health --lane DFG-003 --environment Test
before enrollment. After the first probe, append --resume with the retained
state ID. Exit 2 requires attention, exit 1 indicates a blocked request and
exit 0 for health indicates only a recent local observation with configuration
present. Neither credential validity nor provider access is proven by health.
No timer or notifications are installed.

For a reviewed probe change health to probe and supply --operation with the
stable private operation ID beginning dfg- followed by 8 to 64 lowercase
letters, digits or hyphens. Persist the ID before dispatch. Use the same ID
and state on recovery. Historical receipts do not refresh the observation.
After expiry of an access token, use a new ID only after reconciling the
previous result. The policy expiry remains absolute. The older standalone
preflight command does not supply operation IDs. Do not mix the two routes.

If a managed attempt is unresolved, stop dispatch. Inspect the private
authorization and probe rows together with provider evidence. No automatic
unlock, deletion, new ledger or credential rotation is authorized. Preserve
evidence for the owning lane to adjudicate before resuming. Disable the
command for rollback and retain the existing volume.

### Protected Google enrollment endpoint

The one-shot enrollment application starts with
`python docuforge/oauth_callback.py`. It binds to loopback, so use a trusted
HTTPS reverse proxy on the same host. Disable query, authorization header
and cookie logging at ingress and downstream. Expose only the start and
callback routes. Keep this service separate from the publisher worker and
enable it only for an operator-enrollment window.

Configure `DFG_OAUTH_ORIGIN` with the verified HTTPS origin and register the
exact origin plus `/oauth/google/callback` on the dedicated Google web client.
Bind `DFG_STATE_DIR` to a private directory on retained Test storage, separate
from the publisher ledger. Bind `DFG_GOOGLE_CLIENT_ID`,
`DFG_GOOGLE_CLIENT_SECRET` and a generated operator password of at least 32
characters via secure runtime configuration. The password variable is
`DFG_OAUTH_OPERATOR_PASSWORD`. Supply `DFG_OAUTH_SECRET_RESOURCE` as the full
Google Secret Manager resource using the numerical project ID, and inject
a short-lived `DFG_OAUTH_SECRET_WRITER_TOKEN` for an identity permitted only to
add versions to that specific Test secret. Confirm the provider and cost
envelope before enabling the service. No runtime is provisioned by this code.

The operator opens `/oauth/google/start` on the protected origin, signs in
with the enrollment username `operator`, then selects the authorization
button. Google consent must be for the dedicated client with offline access
and the Drive file scope. The callback uses PKCE, browser-bound state and
a ten-minute window. It returns a generic result to the browser and retains
only a nonsecret version reference on successful storage. Keep the app
disabled after enrollment. If the exchange or storage result is uncertain,
reconcile the enrollment row and secret version independently before a
replacement attempt. Do not discard the ledger or replay the code.

Independently verify the new secret version before binding it as the
publisher's `DFG_GOOGLE_REFRESH_TOKEN` through the approved secret-injection
mechanism. Access to the approved folder through that Google app and its
Picker grant still requires separate verification. Confirm the publisher's
read-only probe and replacement recovery on the same Test volume before
enabling any recurring work.
