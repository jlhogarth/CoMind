# CFR-638 | Write-time retention and partial conversation recovery

Extends [the daily review](2026-12-10-cfr-project-retention.md) on [PR 639](https://github.com/jlhogarth/CoMind/pull/639). Supabase Test only. Production, provider calls, login changes, personal account scraping and grants are outside this change.

## Scope

The database owner can now persist visible project discussion in ordered, locally identified batches. This is an operator relay. It does not observe the ChatGPT app or invent a provider ID. Treat the relay as incomplete even after verifying its hashes. Ingest timestamps are not message authorship times. The source selection is limited to Joseph's authorized CoMind material. Never include credentials, internal instructions, private reasoning or unrelated discussions.

On owner writes, the three security-invoker triggers protect message versions, event references and checkpoints in the write transaction. A failed owner write rolls back its holds. Only the installed postgres owner path performs immediate retention. Non-owner roles keep existing CFR behavior and the daily scan. No read or write grants are added. Attachment references are observed with the message or at review time. Attachment binaries, attachments changed between reviews and unreceived deltas are outside the guarantee.

The daily report distinguishes partial relay batches and nonrelay event counts. Title candidate counts use the CoMind name or a recognized work code. They do not bind, promote, or copy any text. Existing protected archive selection still requires verified project identity. Recent relay activity alone cannot establish native stream health.

## Test installation and checks

Use the verified canonical Test database and direct administrative connection. Apply db/operations/cfr_project_hold_test.sql, then db/operations/cfr_project_intake_test.sql. Reuse the existing Test schedule. For this already-installed target only the revised review function and the new intake operations were needed. Migrations cfr_638_visible_intake_test and cfr_638_source_coverage_test were applied transactionally. The original review body matched the owning commit before update.

Run db/verification/cfr_project_intake_test.sql in Test. It rolls back. It requires the real CFR generation functions. The smaller offline fixture does not implement those. Run db/verification/cfr_project_replay.sql only in a clean disposable PostgreSQL 17 database. It tests review logic, including candidate exclusion. Verify configured clocks and run the normal review twice. The second pass should add zero holds absent concurrent writes.

## Operator procedure

1. Verify the current Test project and project creator. Allocate a local UUID per capture batch before dispatch and preserve it for retries. Do not infer a native conversation ID. Keep selected source, version and digest private.
2. Bind parameters to the following query on the private owner connection. Supply batch UUID, contiguous position starting at one, role, visible text and independently computed lowercase SHA-256 of UTF-8 text. Commit before acknowledging. If the client disconnects, read the ledger for the same batch and position before retrying. A conflicting position fails. Use a distinct linked batch for a correction and preserve the previous one.

```sql
select comind.cm_cfr_relay_visible($1::uuid,$2::bigint,$3::text,$4::text,$5::text);
```

3. Record expected_count and origin_detail in the private conversation metadata at closure. For a continuation record previous_batch. Before backup, verify each message against the event, held version and independent source hash. Do not use a report or successful command exit as a substitute. Record the file digest separately in the private journal. A restored batch cannot prove what happened outside that selection.
4. Use scripts/cfr_restore_visible.py with the private JSON file, trusted SHA-256 and a new private SQLite destination. It refuses to overwrite existing data. Read back visible rows by ordinal. Do not check any recovery output into GitHub.

## Evidence on December 10

- Hosted PostgreSQL 17.11 verification succeeded before and after installation. Synthetic interrupted generation through real CFR functions preserved five events, a checkpoint and two ordered partial deltas. No model invocation. Conflicting retries, missing positions, bad digest and source substitution rejected. Aborted write left no partial receipt. An intervening edit survived reverting the message before review.
- Two real operator batches, 13 sections from the current saved Markdown excerpt and 6 visible follow-up items. Explicitly partial. Message text, role, order, held versions and event digests matched all 19. Replaying the first batch duplicated nothing. The first review added only two conversation holds. Immediate repeated review added zero. Total holds 79.
- Independent private snapshot retrieved after saving. Restored 19 items into fresh local SQLite and verified exact UTF-8 contents and metadata. Offline checks rejected a changed body, truncation, reordering and an incorrect checksum. This is one verified recovery copy, not a scheduled full-database backup.
- 87 of 1,211 unbound threads had candidate titles. No titles or message content exported in discovery. One DFG-002 archive match remains missing. There were zero nonrelay project events within 48 hours. No conclusion about personal ChatGPT delivery can be drawn from these records.

## Recovery and limits

On trigger failure the owner transaction fails. Inspect the specific error, reconcile durable rows, then retry the same identity only. If necessary suspend the three new triggers by name under the Test change process and return to the existing daily sweep. Retain all recorded evidence. A daily sweep cannot recover overwritten content that was never observed. A later authorized native export must be reconciled through CHIST, with explicit branch and identity checks. Do not mark conversation loss closed until a continuing source, end-to-end restart and backup cadence are independently verified.
