# AED conversation stall correlation and capture contract

Current lane: #489 consumer proof and #491 / draft PR #577. Joseph asked to connect an observable conversation interruption to a real work stall before offering an approved wake. Tier T1 for branch code, local tests, and read-only metadata queries under L4A. No new schema, browser login, provider call, spending authority or Production activation. The one-hour Temporal trial runs independently.

## What the live records establish

Read-only RunBook inspection on November 30 at 04:51 UTC found two active ChatGPT bindings. One lane is blocked. NOTEBOOK-001 is in progress in the ledger and has four historical recovery rows, including unavailable returns. Neither lane has an expected-progress checkpoint or a typed current-path observation. Exact UUID/URL joins from these registered lanes to the CoMind continuity database yielded zero matching conversations and zero matching failed/interrupted generation rows. These are coverage gaps, rather than findings about the state of every ChatGPT conversation. The exact NOTEBOOK-001 SQL snapshot passed through the correlator as `unverified / canonical_lane_readback_missing`. No approval was requested or authorized.

## Correlation rule

A candidate requires a current authoritative lane readback with no active owner lease or blocking/wait condition, an immutable pending-work checkpoint with a missed deadline, an exact active MP-007 binding, and a recorded last verified semantic progress event. New verified work progress after the checkpoint suppresses the candidate. Heartbeats and conversation activity are excluded by the existing AED progress classifier.

At the same registered destination and turn, require either a visible interruption or two distinct idle observations at least one minute apart with the same unanswered user message and unchanged prior assistant tail. Both must be after the expected deadline. The newest lane readback must be at least as recent as the relevant thread read. Fresh evidence is limited to 15 minutes. If the thread is still generating, completed the reply, has a different current user message, or is unavailable, hold or exclude as appropriate. These thresholds are conservative Test defaults. They are not proof of OpenAI internal execution state.

## How to collect and correlate

Reuse the private RunBook timeline and the existing authenticated CBE browser readback. That capture route must persist visible status and stable message identifiers from the active path of the exact registered Test conversation. It must verify the target account/workspace and URL in the existing governed profile. Capture an actual interruption marker if the client exposes it. An ambiguous path, missing identifiers, sign-in wall, or unrendered status is unavailable. No browser scraping of unrelated conversations, raw credentials, or transcript goes into the ledger or public PR.

Each typed timeline event has a stable `source_ref` and a `details.aedStallEvidence` object with `kind` and `data`. The recorder is the approved operator or workload writer for that source. An input JSON label does not authenticate the source.

| Kind | Data retained |
| --- | --- |
| `lane_readback` | `actionable`, `dependenciesValid`, `waiting`, `blocked`, `mandatoryStop`, `activeLease`, `wakeCondition`, `blocker`. Verify live ownership and dependency status. |
| `expected_progress` | `workKey`, `bindingEventId`, `conversationId`, `expectedProgressBy`, `userMessageId`, `baselineAssistantMessageId`. Capture after agreeing the next deliverable and before its deadline. The source receipt states the expected deliverable. |
| `verified_progress` | Existing AED progress `type` and `verified`. Record provider source reference and time on the original timeline event. |
| `visible_thread_readback` | `source: chatgpt_visible_readback`, `conversationId`, `bindingEventId`, `userMessageId`, `assistantMessageId`, `state`. Use distinct independently captured source refs. |
| `correlation` | Exact report returned by the correlator. Write only after verification as a `verification` event with outcome `pass` for `ready_for_observer_review`. |

Operations: run the metadata inventory SQL first. Then use `node server/scripts/aed-correlate-chatgpt-stall.mjs --work-key <registered-work-key>` with an existing authorized TLS read-only `AED_STALL_READ_DATABASE_URL`. The query runs in a read-only transaction and has timeouts. The same SQL output can be saved privately and fed as the file argument. Do not commit snapshots containing identifiers. Neither path writes events or sends a prompt.

To witness a true consumer wake, first register a harmless Test task and its exact expected turn, then observe a controlled interruption or verify a missed deadline with independent reads. Keep the stall receipt in the private RunBook. Present the exact thread and message here and agree a send time with Joseph. The recovery event and his separate approval must both reference the same `stallEvidenceId`. The dispatcher validates that event's type/outcome, age, exact binding, and absence of newer source evidence at each authority check, including pre-submit. New evidence requires recorrelation and a fresh approval. A final browser receipt references the same stall ID. Record observed post and response start, then prove meaningful work advanced separately.

## Reuse and verification

- CoMind's existing `server/src/archive/chatgpt-export.ts`, `chatgpt-live-reconcile.ts`, and certified archive history analytics already offer historical IDs, message fingerprints and partial-generation reconciliation. Analytics can aid discovery. They cannot establish a current unanswered turn.
- [OpenAI consumer export](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) supplies retrospective JSON. [OpenAI Codex app-server](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md) offers thread/item timestamps for Codex sessions the app server actually owns. [OpenAI Conversations guide](https://developers.openai.com/api/docs/guides/conversation-state) documents API conversation state. None of these establishes a live consumer ChatGPT watch in this environment.
- [ChatGPT Exporter](https://github.com/pionxzh/chatgpt-exporter) is an example of a third-party browser export approach. It was reviewed as a reference only. CoMind already has an export parser and an authorized browser route. No browser extension or undocumented API was adopted.

Server build and 27 targeted tests passed locally. Read-only SQL snapshot and aggregate inventory succeeded against the connected RunBook. The new dispatch authority SELECT was also executed on that provider with synthetic mismatched identifiers and returned false. This is SQL compatibility and denial evidence, not a live browser approval test. Isolated fixtures exercise a correct exact join, foreign threads, replay, stale evidence, planned waits and current progress, all with no wake authority.

Hosted acceptance remains open until a trusted live evidence writer and approved read-only capture produce the first Test correlation receipt. Existing L4A gate, CLEAR, fencing and one-attempt safeguards remain. Rollback reverts the branch commit. Added runtime load is bounded read-only metadata queries and a lookup on the scoped work/event at each existing dispatch authorization stage. No model or host charges.
