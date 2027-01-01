# NCAP #600: forced native MCP server replacement

T1 isolated Development/Test on draft #601. Parent ea60ae49f0419da30632392815fc38f6eb9f5b40. No new service, credentials, grant, live provider, billing change, deployment, or Foundry dispatch. Existing canonical journal is authoritative, not the disposable SQLite fixture.

## Dependency and verification

The official SDK 2.6.0 TasksExtension accepts a TaskStore that persists creation before acknowledging it and filters read/cancel by principal. The previous probe used memory only. This follow-up implements a **synthetic isolated** SQLite TaskStore and one transactional test effect. It supports only working/completed/cancelled and never requests input; not a production store or a deployment proposal. The store binds a fixed test principal to the local process connection, not real OAuth. SQLite WAL and FULL synchronous transactions persist task creation before return and couple one synthetic effect with a terminal result. A unique task ID and effect key disallow duplicate effect. An expired task cannot be recovered. The test kills the actual child process with SIGKILL, checks termination and distinct replacement PID, uses the same task ID without resubmission, verifies foreign-principal get/cancel denial indistinguishable from unknown task, and checks cancelled work remains cancelled after replacement. Independent read-only SQLite inspection verifies two submitted task rows, exactly one effect matching the recovered task, then deletes only the temporary fixture. Candidate output is not review or delivery.

Local commands: install pinned packages as in the existing probe, copy scripts/ncap_native_mcp_restart_probe.mjs and scripts/ncap_native_mcp_adapter.mjs into the isolated SDK directory and run node ncap_native_mcp_restart_probe.mjs. First attempt exposed real SDK resultType=complete discriminator; corrected the assertion to verify exact protocol result, not strip the field. Retest passed:
```json
{"status":"passed","scope":"isolated SQLite synthetic effect","killed_original_server":true,"replacement_same_task":true,"candidate_only":true,"second_replacement_no_replay":true,"foreign_principal_denied":true,"cancelled_task_retained_no_effect":true,"tool_submissions":2,"effects":1}
```

Existing native workflow adds a single check using the same pinned SDK installation, no new runner, upload or cache. Exact checkout assertion added. Public standard runner compute is included: https://docs.github.com/en/billing/concepts/product-billing/github-actions . Account budget stop and storage availability independently checked before enabling CI; actual invoice not inferred. Private billing figures remain in the private RunBook. If provider denies storage or compute, stop rather than change budget. No new paid inference.

## Owner dependencies

#643 / #645 retains actual worker admission, signed independent reviewer, lease fencing and result; #646 / #647 owns governed outcome route and return proposal. The SQLite fixture is not a substitute for those owners' authorized durable broker or consumer endpoint. Existing authorization horizon has elapsed and fresh effective authority and safe canonical DB are required; do not revive old leases or dispatch. Use only exact live scoped bindings and normal authenticated route once confirmed, then force interruption, verify independent signed review, one actual originating receipt, duplicate suppression and stop. No new outbox, scheduler, or security control. #491/#577 and #489 own consumer return. Operator Console/device acceptance left to founder.

Rollback: revert this isolated change; existing workflow and adapter remain. Fixture cleanup removes only temporary self-created files; no application state altered.
