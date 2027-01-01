# Weekly compute report (Test, #654)

GitHub runs the workflow Friday at 08:17 Indianapolis, on manual main dispatch, and after a main change to these files. PRs run synthetic tests only. The run creation date determines the most recent Friday UTC cutoff even on retry. This preserves an immutable first snapshot per cutoff. A late billing correction needs a separate reconciliation. No new software install, paid inference, or production writes.

The runner requires the existing Test session URL, a pinned CA and PostgreSQL client. It reads the CINT/COMIND paid API register plus Actions metadata. Optional organization access uses a separately authorized COMIND_FINOPS_OPENAI_ADMIN_KEY secret with the separate COMIND_FINOPS_PROJECT_IDS Actions secret (comma-separated confirmed OpenAI project IDs, no spaces). Leave both unset unless approved. A project inference key is unsuitable. Incomplete buckets, API failures or unmapped rows suppress that source. Only USD organization costs and completions usage are supported. Other usage and untagged projects may be missing. Reconcile via the provider dashboard. The 30% signal is a reporting heuristic, never a spending decision.

The private consumer reads comind.cm_journal_entry by finops-weekly and cutoff tags. No private summary in public Actions. For missing receipts inspect the workflow and Test binding, then rerun the original run. A write followed by lost acknowledgment reuses the same UUID. A missing or unsafe private destination must fail. Disable Weekly compute report to stop. Keep historical records. No independent notification is sent by the Python process.

Run python3 -B -m unittest discover -s scripts/weekly_compute and node --test server/test/live-recovery-registry.test.mjs. Verify one private row after actual unattended pickup, reader acknowledgment, repeat without duplication, and stop before promoting recovery status.


## Native cost dimensions (#654 successor)
The existing approved Usage API Read Admin key is sufficient if live coverage succeeds. Do not create another key or widen its privileges merely to interpret charges. Costs requests use native project, line item, model family, API source and completion window grouping, and consume returned model, token type, quantity, quantity unit and list amount where present. Null/missing labels remain unattributed; unlabeled never means Direct API. A rejected HTTP 400 expanded grouping falls back to the original scoped project/line-item totals; other failures remain unknown. No custom price mapping, token inference, currency conversion or cross-dimensional addition. Weekly list-price totals require a window starting on or after Dec 17, 2026 UTC and complete returned values. List prices are not cash charges, grants or spending headroom. Existing Test receipts and Costs totals remain separate.

Main changes to this workflow run a separate read-only native coverage probe over the last 14 complete UTC days after ordinary report reconciliation. The probe refuses fallback and logs only capability flags (no amounts, project IDs, labels, credentials or response bodies). It never creates or replaces a journal entry. A green probe establishes read access and schema coverage, not attribution of every historical charge. The next scheduled cutoff uses the new rendering; independently verify its single private receipt and bounded coverage. Preserve historical reports and the existing Friday schedule. Source: https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs

## Native filter acceptance
On a trusted main push, a separate read-only probe compares the same complete day/project totals across native grouped and unfiltered Costs reads, both documented API-source selectors, and one exact observed non-null reporting family. Missing coverage, an unexpected source label or unequal scoped totals fails closed; no family observed is explicitly not exercised. This step uses the existing approved scoped key and logs capability flags only; it makes no journal mutation or model call. PRs use synthetic fixtures only. Keep the scheduled report unchanged.


## Private project scope cutover (#654)
Use an Actions secret, not a repository variable, for the existing exact project
scope, because the job environment is visible in Actions logs. Before merging,
the authorized repository administrator must copy the existing exact scope into
the secret without emitting its value, verify secret presence and scope through
the authorized private settings, and independently reconcile the next scheduled
run. Do not replay an immutable cutoff to change historical evidence. Existing
missing/malformed scope behavior rejects organization-wide collection.
Do not remove the prior configuration or delete historical logs until the owner
has privately reconciled the exposure and approved any necessary disposition.
Rollback: disable the existing weekly workflow if necessary, preserve all
receipts, and correct the secret; do not revert to public variable transport.
No new API key, inference, runner, or service is required. Local synthetic
verification does not prove actual hosted masking or secure binding.

### January 1, 2027: list-amount verification gate
Native field support already exists; do not add another billing classifier.
Two synthetic regression tests distinguish the documented Dec 17 rollout
boundary, a complete zero list amount, absent/null amounts and invalid currency
or nonfinite values. The existing PR's hosted test is credential-free and
does not perform OpenAI reads, write a journal entry or change runtime settings.
Actual provider availability and secure main cutover must still be verified
through the existing authorized secret and natural scheduled path.
