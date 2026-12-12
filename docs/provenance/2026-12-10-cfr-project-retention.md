# CFR-002E | Exact CoMind project retention in Test

[Issue 638](https://github.com/jlhogarth/CoMind/issues/638) implements one part of [387](https://github.com/jlhogarth/CoMind/issues/387). No Production activation. Scope is Test, no provider inference, no new service and no automatic deletion.

## Decision and limits

Keep the full observed thread indefinitely once project identity is established. Never substitute a synopsis or rely on 24 hours of activity as the test of importance. Use a daily 48-hour overlap to report recent activity. Scan the entire eligible history for unheld evidence, including older imports after delays and outages. A history row missing from the source cannot be reconstructed by a review job.

- Scope the canonical COMIND project to the existing live and native_chatgpt_live sources. Other project IDs and unreviewed source labels are excluded. Source labels alone do not prove these are real user turns.
- For exported conversations require an active, unsuperseded COMIND ChatGPT binding through the work item and canonical project, a certified native export, PASS import and present snapshot. Hold the immutable observation, including raw mapping and all branches. Never match by title or copy unrelated conversations. A retired binding stops further discovery and leaves existing evidence held.
- Keep immutable event and checkpoint sources in place with restrictive references. Preserve exact observed versions of mutable messages, attachment references and conversation records by SHA-256 of PostgreSQL JSONB text under UTC. This is version evidence, not original export file bytes or attachment binaries. Revisions between scans depend on upstream event persistence. Distinct content is held once per source key. Replay does not establish the order of a return to a previously seen version.
- Private owner-only tables use RLS and explicit role revocations. No new API route or elevated function. The Test owner can still change the database. This is not independent disaster recovery. Do not drop this Test database without separately verified backup and restore.
- Unbound archives stay in the original archive. No free-text classification, sharing, automatic memory promotion or prune action. The old 36-hour minimum policy has no enabled executor. Future disposition must check all project holds and obtain separate authority. No native ChatGPT app telemetry, private reasoning, or live personal transcript access is implied.

## Verification and operation

Use an empty disposable PostgreSQL 17 database for db/verification/cfr_project_replay.sql. Never install its fixture on a hosted database. The isolated PostgreSQL 17.5 PGlite test executed those files in order including a repeated install. Verified Unicode and newlines, revised text preservation, 26-hour activity, distinct project and retired binding exclusion, both branches, delayed event recovery beyond 48 hours, duplicate resistance and blocked source deletion. The psql wrapper itself was not run.

In canonical Supabase Test PostgreSQL 17.11 the install and schedule dry run rolled back cleanly. Applied db/operations/cfr_project_hold_test.sql using the migration transaction for cfr_638_project_hold_test. Executed the review, then db/verification/cfr_project_hold_test.sql inside its rollback boundary. The verifier tests owner-only privileges, replay, version integrity, scope and immutability. No credentials or conversation text belong in this repository.

First review Dec 10 at 19:42:35 UTC inserted 39 holds. Six conversation versions, ten messages, nineteen events, three checkpoints and one archive version. Independent joins matched ten source texts, all nineteen event digests and twelve mapped nodes including eleven messages. No observed internal sequence gaps or archive count mismatches. Four incomplete generations, zero project activity in the preceding 48 hours, one missing export among two active bindings, 1,211 unbound archive candidates. No inference that those candidates belong to CoMind. Sequence checks cannot detect a missing tail without provider terminal evidence.

Test cron job 5 ran under a temporary canary schedule at 19:43 UTC on Dec 10, run 89660 succeeded, second receipt added zero holds. Applied db/operations/cfr_project_schedule_test.sql to the same job and read back active daily 05:17 UTC. Review 24-hour cadence, no automatic expiry. The first regular daily tick was still in the future at acceptance. No external alerting is implied.

Inspect as the Test database owner only.

```sql
select reviewed_at, report from comind.cm_cfr_project_review order by reviewed_at desc limit 2;
select kind,count(*) from comind.cm_cfr_project_hold group by kind;
select j.active,j.schedule,r.status,r.start_time,r.end_time
from cron.job j left join cron.job_run_details r using(jobid)
where j.jobname='cfr-638-test-project-review' order by r.start_time desc limit 3;
```

If a receipt is older than 25 hours, check cron errors and active work, then run select comind.cm_cfr_review_project() once. Compare new holds, gaps and missing archives. Stop automation with select cron.unschedule('cfr-638-test-project-review') while retaining evidence. No deletion rollback. If storage or review latency grows, measure the full scan before introducing a high-water mark and preserve late-arrival coverage.

## Remaining intake

The DFG-002 binding lacked a matching certified snapshot. Reconcile the next owner-provided export through CHIST with its source IDs and checksums, then rerun the review. Verify that the missing count falls and exact branch nodes match. Do not associate private chats through keyword inference. For new CoMind turns use CFR commit-before-delivery, reconnect by sequence, then verify an interrupted real turn against a terminal receipt. A native iPhone stream ending before any durable observation remains outside this retention guarantee.
