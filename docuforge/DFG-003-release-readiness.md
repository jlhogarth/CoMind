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
