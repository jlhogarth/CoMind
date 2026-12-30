# RunBook write failures in Test

[Issue #667](https://github.com/jlhogarth/CoMind/issues/667) owns the failure trigger. [Issue #555](https://github.com/jlhogarth/CoMind/issues/555) owns the active-volume binding, read-only scheduler, and Console cutover. The writer runs only when explicitly configured for Test. The existing Viewer has no write scope.

## Operator entry point

Build `server` and use the compiled `server/dist/runbook/write-once.js` command. Configure the verified private Test provider bindings before use.

- Set `DRB_WRITE_MODE=test` and `DRB_WRITE_TEST_PROJECT_ID` to the verified CoMind Test project reference. Point `DRB_WRITE_DATABASE_URL` at its direct PostgreSQL endpoint and use the dedicated `comind_runbook_write_test` login. Supply the trusted TLS CA file in `DRB_WRITE_DATABASE_CA_FILE`. The migration creates a disabled login. Credential activation is a separate hosted Test action.
- Set `DRB_WRITE_VOLUME_ID` and `DRB_WRITE_TAB_ID` from the private active-volume register. The Test singleton must select the same volume and have readiness enabled by #555. The writer holds a shared lock on that row during each Google append. An operator changing the active volume first holds readiness and drains open incidents.
- Set `DRB_WRITE_GOOGLE_CREDENTIALS_FILE` to the approved Google writer identity scoped to the authorized Test document. Keep the credentials and entry source outside the repository.
- Invoke `node server/dist/runbook/write-once.js append` with three arguments after `append`: a stable operation ID, the responsible owner reference, and a restricted reference to the source text. Pipe the exact UTF-8 entry text to stdin. Use the same operation ID, references, and text for `retry` or `reconcile`. A restricted source copy must remain retrievable until disposition.
- Invoke `node server/dist/runbook/write-once.js list` to read unresolved incidents. It shows the operation ID, owner, restricted source reference, state, attempt count, first failure, and timestamps. Use stable references without credentials or query parameters. Ordinary confirmed writes leave no incident. A pending row can also represent an operation interrupted before acknowledgment.

The operation is durable before dispatch. Replay reads the original document and its full tab body, checks exact operation markers and content, and submits only with a fresh required revision. `reconcile` is read-only, including for an incident on a prior volume. After a single definitive refusal, it can also close an incident when the original is empty of the marker and the same entry appears exactly once in the authorized, ready successor. An operator who moves the entry through an authorized path must preserve its opening `[RUNBOOK-OP:<operation ID>]` and closing `[/RUNBOOK-OP:<operation ID>]` marker lines and the original text between them. `retry` is explicit and bounded to one additional provider attempt for revision conflicts or unknown acknowledgments that reconcile to absence. Generic precondition failures, marker conflicts, stale destinations, and access refusals stay held. A recovered write remains open until a separate Docs read proves the entry appears once. Provider response bodies and entry text are excluded from the journal and command output. Direct edits in Google Docs or the chat connector are outside this trigger until those writers adopt this entry point.

## Verification and stop

`runbook-write-trigger.test.mjs` exercises the Google request shape with a stub, and the journal with a disposable PostgreSQL 17 database named `drb_write_test`. It forces a worker exit after a simulated provider commit. A fresh execution uses the journal and document readback to resolve the incident without another append. Hosted acceptance requires the dedicated credential, a protected Test binding, a controlled failure on the actual Docs route, and an independently read incident and recovery receipt.

To hold the writer, clear the Test writer switch or hold the shared readiness binding. Drain the in-flight writer and retain the journal. The real Google write lane remains separate from the weekly Viewer check.
