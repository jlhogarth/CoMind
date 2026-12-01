# CoMind DocuForge DFG-001

DocuForge creates an editable Word source and derives a tagged PDF from it. The versioned registry defines preservation and format-specific checks. The manifest binds the files, source provenance, validation and Drive readback to the exact bytes. This workflow runs on demand in Test under [issue #534](https://github.com/jlhogarth/CoMind/issues/534) and [PR #557](https://github.com/jlhogarth/CoMind/pull/557).

## Build and verify

Run from the repository root with Python 3.11 or newer, LibreOffice Writer (`soffice` on PATH), and Liberation Sans available.

```sh
python -m pip install -r docuforge/requirements.txt
python -m unittest discover -s docuforge -v
python docuforge/generate.py docuforge/foundation.json ./dfg-output
python docuforge/verify_foundation.py docuforge/foundation.json \
  dfg-output/DFG-001_Foundation_v0.2.docx dfg-output/DFG-001_Foundation_v0.2.pdf
```

The PDF verifier checks the resolved page numbers in the contents and index, as well as metadata, extractable text, tag structure, and footer numbering. Render and inspect every page of both files. The Word verifier exercises an edit, save and reopen in memory. The foundation has no embedded artwork. A changed source or tool version can change the output bytes or pagination, so rerun verification for each generated package. Use a fresh output directory.

Each publication manifest records the Python, `python-docx`, `pypdf`, and
LibreOffice version strings. Publication stops if a version cannot be read.
The pinned Python packages and recorded converter version make the build
environment auditable; they do not promise byte-for-byte identical output
across all platforms.

The DFG pull-request workflow runs the complete DocuForge test suite and audits
the fully pinned direct and transitive Python requirements for published
vulnerability advisories without resolving floating packages. A
passing audit is a point-in-time check against the advisory data available to
the runner, not a guarantee against unknown vulnerabilities or host operating
system issues.

## Private Drive publication

Use the authorized destination under CoMind / 04_Product_Modules / DocuForge / DFG-001. Verify the folder ID, hierarchy and sharing before use. Search by exact filename before upload. For a retry, compare the existing authenticated download with the local digest and stop on a mismatch or an ambiguous duplicate. Upload binary Office and PDF files without converting them. Read metadata and download each stored file into a clean directory under its original filename. Obtain the receipts through the authenticated connector, and keep signed transfer references outside the manifest.

Use `package_manifest.py --help` to package a run. Its context JSON maps to the keyword arguments of `manifest.build_manifest` and supplies observed source references and hashes, validation checks, environment references, and the expected destination. Each receipt must include the observed `file_id`, `folder_id`, `mime`, `bytes`, `retrieved_utc`, and `authenticated`. The verifier compares the bytes in the readback directory with the source hashes and records a failed publication on mismatch. Store the resulting JSON in the same private folder. Preserve the manifest's own file ID and digest externally to avoid self-reference. Reconcile via the existing RunBook.

The registry documents PowerPoint and Excel conversion risks. Those formats have preservation and validation requirements. DFG-001 only exercises DOCX and PDF generation, binary Drive upload and authenticated readback. Hosted activation, native Google conversions and Education Center integration are future milestones.

## DFG-002 one-request Test publishing

The command accepts the sectioned JSON format used by `foundation.json`. The
current renderer and verifier require the foundation template's contents,
index, and format-registry section. The Test host must provide LibreOffice,
the Python dependencies listed above, one preapproved private My Drive folder
as `DOCUFORGE_TEST_FOLDER_ID`, and a current Google Drive access token through
its existing secret injection as `DOCUFORGE_DRIVE_ACCESS_TOKEN`. The authorized
identity must be able to inspect the folder, reserve file IDs, create files, and
read them back. The runner refuses a shared destination. Keep the token out
of commands, request files, and logs.

Use one persistent private local state directory on the Test host. Set
`DFG_STATE_DIR` to that directory, `DFG_REQUEST_ID` to a unique operator-selected
identifier, and `DFG_SOURCE_JSON` to the source file:

```sh
python docuforge/publish.py --state-dir "$DFG_STATE_DIR" run \
  "$DFG_REQUEST_ID" "$DFG_SOURCE_JSON" "$DOCUFORGE_TEST_FOLDER_ID"
python docuforge/publish.py --state-dir "$DFG_STATE_DIR" events \
  "$DFG_REQUEST_ID" --runbook
```

The runner saves validated bytes and Drive IDs before upload. It uses a fresh
authenticated read and SHA-256 for the Word file, PDF, and receipt. Rerun with
the same request ID, source, destination, and state directory after an
interruption. A different source or destination with the same ID is rejected.
An earlier verified file that becomes missing or mismatched blocks replay. A
credential change or an external Drive change can require operator action.
Keep the local state backed up for the approved retention period. Running the
same request against a fresh or different state directory loses its retry
guarantee. This is a single-host, on-demand runner for internal Test artifacts.

For a DFG-003 acceptance run, bind the generated receipt and RunBook events to
the exact candidate before starting the runner. These values are metadata, not
secrets:

```sh
export DFG_WORK_KEY=DFG-003
export DFG_DEV_ISSUE=621
export DFG_DEV_COMMIT="$(git rev-parse HEAD)"
export DFG_DEV_PR=621
```

The receipt name and stable RunBook references use `DFG_WORK_KEY`. The
manifest records the configured issue, full commit SHA, and PR number. If those
variables are unset for a general DFG-002 run, the corresponding manifest
values remain unknown (`null`) instead of inheriting a stale hard-coded
development reference. Keep these values, including `DFG_WORK_KEY`, unchanged
when resuming an existing request; use a fresh request ID for a new candidate
acceptance run.

### Test state backup and restore

The SQLite state contains the generated DOCX/PDF bytes, manifest, receipt,
Drive IDs, and event history. Treat it as private source content. The runner
stores the database as operator-owned mode `0600` inside an operator-owned mode
`0700` directory. Backups are plain SQLite files, also mode `0600`; keep them
only in an access-controlled, encrypted storage location approved for the
source classification. Do not put backup files in Git, CI artifacts, or a
public Drive folder. DFG-003 has not defined an approved retention duration;
that decision is required before a Production service stores real user content.

Stop the publisher before taking an operational backup. The command takes the
same exclusive `publisher.lock`, checks SQLite integrity and supported schema,
and verifies stored artifact bytes against any recorded manifest before using
SQLite's online backup API. It will not overwrite a backup:

```sh
umask 077
mkdir -m 700 -p "$DFG_BACKUP_DIR"
python docuforge/state_archive.py backup "$DFG_STATE_DIR" \
  "$DFG_BACKUP_DIR/docuforge-$(date -u +%Y%m%dT%H%M%SZ).sqlite3"
```

Record the returned SHA-256 in the private operational record beside the
backup reference. Restore into a new empty state directory using the digest
from that independently retained record:

```sh
python docuforge/state_archive.py restore \
  "$DFG_BACKUP_FILE" "$DFG_BACKUP_SHA256" "$DFG_RESTORE_STATE_DIR"
```

Restore refuses a missing or mismatched digest, invalid SQLite state, insecure
file/directory permissions, or an existing `publisher.sqlite3`. It validates
the restored database before linking it into place. A successful restore
proves state integrity only; it does not prove Drive credentials, destination
permissions, or that remote files still exist. Reconcile those facts by saved
Drive IDs and authenticated metadata/readback before resuming a request.

Before Production, an operator must test the approved encrypted backup location
and recovery host, define retention and deletion evidence, and document who can
access or restore state. The current implementation checks local permissions
but does not encrypt backups, rotate keys, schedule backups, or perform remote
retention/deletion.

### Operator response, stop, and rollback

DocuForge is an on-demand, single-host runner. There is no background worker,
automatic alert, service manager, or availability target. After each run, inspect
the request journal and export its events to the existing RunBook:

```sh
python docuforge/publish.py --state-dir "$DFG_STATE_DIR" events \
  "$DFG_REQUEST_ID" --runbook
```

On any blocked stage, retain the private state and request ID. Do not create a
replacement request or delete Drive objects to make a retry look clean. Check
the recorded stage and exact Drive IDs, read back metadata and bytes, then
correct the root cause. For authentication or destination permission failures,
stop and obtain the already-authorized identity or folder access. For timeout
or uncertain upload, reconcile by the preassigned ID and authenticated bytes;
resume only with the same request ID, source, destination, and state directory.
For a missing or mismatched previously verified object, stop and escalate for
operator review; the runner intentionally will not recreate it. For corrupt or
stale state, preserve a copy for investigation, validate a separately recorded
backup digest, and restore only to a new empty private state directory. Never
blindly retry ID reservation or replay against a different state directory.

To stop a run, interrupt the local process and wait for it to exit so its
exclusive lock is released. Keep the state and Drive artifacts intact. This
Test release has no persistent service to roll back. If a candidate causes a
regression before merge, stop using that candidate and return to the last
reviewed commit; keep its state unchanged and reconcile remote Drive state
before resuming. No automated database migration or remote deletion is part of
this lane. Production rollback, alerts, service supervision, recovery objectives,
and on-call ownership require a separately approved hosted design.

The `events --runbook` command emits named arguments for the existing
`comind_pm.record_runbook_event` writer. The governed relay can use each stable
`p_source_ref` to reconcile an uncertain append before replaying. Emit and append
events in sequence. The local journal can be inspected while a run is active.
A crash may leave the latest artifact in a pending stage. Restarting with the
same ID is the safe next action. Runtime delivery to the existing writer and
the deployed Console/AED consumers depend on their Test bindings.

### Live interruption acceptance

`live_interruption_test.py` is a one-shot Test harness. It requires a fresh
request ID, the same configured private folder and authorization as the
publisher, and a private persistent state directory. It forks, uploads the
first real DOCX using its reserved ID, exits the child immediately before
recording the response, and resumes in the parent with the same SQLite file.
It verifies all three files by authenticated readback, replays the request,
and lists exact-name children to require one stored file per name and ID.

```sh
python docuforge/live_interruption_test.py --state-dir "$DFG_STATE_DIR" \
  "$DFG_REQUEST_ID" "$DFG_SOURCE_JSON" "$DOCUFORGE_TEST_FOLDER_ID"
```

Keep the state directory after the run for audit and recovery. Do not rerun
this one-shot harness using the same request ID; use `publish.py` to retry an
interrupted request. A `PASS` result must include three authenticated SHA-256
readbacks, exactly one listing match for each generated name, and an unchanged
receipt on replay. A failed or ambiguous result remains blocked.

The approved DFG-001 folder is a private **My Drive** folder. Google service
accounts cannot own files there. Use an already authorized human OAuth identity
with access to this folder and inject its short-lived Drive token through an
approved secret/session mechanism. Do not store an OAuth refresh token in the
repository, Codespace filesystem, or SQLite state. A Codespace can hold the
state for a bounded Test run, but its default retention and compute limits do
not make it an always-on service. The existing GCI service-account federation
is a different lane and is not a substitute for folder-scoped user access.
