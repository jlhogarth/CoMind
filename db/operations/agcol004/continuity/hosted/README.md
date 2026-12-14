# Hosted receipt check for Test

The read-only Test endpoint validates a GitHub workload token and a separate, expiring admission for the exact run, attempt, merge revision and reviewed manifest. Only the 17 closed Test contract receipts are projected. No model or task writer receives service credentials. Each call rechecks admission. Never authorize unreviewed revisions or fork workflows.

The Test operator installs receipts.sql once and deploys index.ts as agcol004-receipts with application-level GitHub JWT verification. After inspecting the workflow and PR head, match the GitHub run, current attempt and PR merge SHA. Insert that binding in agcol004.hosted_probe for at most 20 minutes. Verify the manifest against agcol004.hosted_receipts and verify.py first. Revoke by setting revoked to now() for the exact run. A denied or expired grant should never be automatically renewed.

The workflow reads and compares actual GET and MCP responses. This broker has one aggregate verification scope. It cannot dispatch agents or expose conversation bodies. Retire the PR-specific admission when this proof closes. Disable access by revoking admissions first, then retire the function and RPC while preserving evidence. Keep the table private.

observe-day.sql is a separate one-time Test installation. It monitors the existing worker, tests scoped reads and records counts, never inbox text. It stops after 1,440 UTC minute slots. Missing minutes count as gaps. Compare distinct slots, exactly one successful tick per slot, zero failures, 17 passing reads and verified versus committed outputs. Idle ticks cannot prove task pickup. Disable only agcol004-day-observer to stop early. This observer measures the database worker separately from hosted endpoint availability.
