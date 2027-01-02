# AGCOL-004 Test continuity

[Issue 643](https://github.com/jlhogarth/CoMind/issues/643) · [PR 645](https://github.com/jlhogarth/CoMind/pull/645)

## Runtime

Use only on the isolated AGCOL-004 project with work-private.sql installed. The Test operator applies continuity.sql in one transaction. Job agcol004-continuity invokes `call agcol004.continuity_tick()` once per minute. Reuse the existing job. Never run the historical commissioning files as migrations. The procedure handles one eligible task per tick and does no paid inference. It cannot grant itself authority. The cron broker runs as postgres and assumes the exact enrolled database principal for input, contract and submission. This is a privileged shared broker. It does not provide independent machine authentication.

Commission only an exact approved brief, target, revision, C1 capability, principal and expiry. Require a held reservation, a unique grant, scoped input reads, output permission and no previous artifact. Each agent may have one active private draft grant per project. Templates are literal. Unknown work stays unclaimed. An operator can block the exact task or revoke its grant. Pause the job with cron.alter_job after matching its name and command. Preserve evidence and check for an in-flight commit before retry. Restore the prior procedure only after stopping and reconciling outstanding work. Remove private_contract execution privileges on retirement.

## Capabilities and limits

The contract template generates one task-specific OpenAPI 3.1 operation and MCP tool descriptor. The grant ends at submission. These artifacts convey no access. The local Node 24 harness instantiates an ephemeral HTTP route and MCP stdio child for each role. It implements a minimal initialize, list and call exchange. No public endpoint, hosted provider or general tool installation is enabled.

Before accepting other work, bind a renewable workload identity, required server and tool versions, input and output scopes, limits, review destination, deadlines and stop controls. Prove authenticated read, authorized reversible write, receipt verification and negative cross-role checks on the actual target. Hold unsupported work before claiming. Never use personal credentials as a substitute. #630 and #646 own the separate machine integrations.

## Verification

Run verify-continuity.sql only with idle scopes in Test. It rolls back a stop, revoked feedback access, normal submission and replay check. The rehearsal directory preserves historical one-time experiments, including two intentional post-commit failures in initial.sql. Do not reinstall it. Verify prior receipts with verify-c.sql, verify-waves.sql and verify-contracts.sql. Keep the latter result private. Node 24 runs `node contract-test.mjs` with local fixtures or accepts a private JSON array of the verify-contracts rows as its first argument. The virtual clock covers 168 hourly labels for each role. It cannot measure sustained uptime or actual token renewal.

## December 13 Indianapolis evidence

Job 20 recovered an expired VAULT lease in approximately 30 seconds and preserved a single result across a lost acknowledgement. RADAR progressed concurrently. The separately scheduled Compliance Advisor review held general launch. Runs 118612 through 118651 included 24 distinct successful task processes over 92 seconds, across two waves. All 17 role contracts then closed with matching hashes. Their local harness passed 2,856 calls and 204 missing-scope denials. The Test broker returned to minute cadence. No Production action or provider billing was authorized by these checks.
