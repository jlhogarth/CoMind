# NCAP-001 native Codex adoption checkpoint

Date: 2026-11-29. Owner: issue #600, Native Capability Watch continuation.
Authority: Joseph explicitly directed autonomous L4A follow-through.
Tier T1: isolated probe, code and evidence. Live security policy changes remain outside this slice.
Baseline main: bd3c8010fe0ecb5bcb6b0ef6c04868f2b5042449.

## Verified findings

- Installed CLI: codex-cli 0.172.0-alpha.2. This is an alpha build; do not equate it with stable 0.172.0.
- Executed codex exec --help, codex exec resume --help and app-server generate-json-schema --experimental.
- Generated ThreadStartParams and ThreadResumeParams both contain approvalsReviewer, sandbox and cwd.
- Reviewer enum includes user, auto_review and the legacy guardian_subagent. Schema presence proves interface support only. No reviewer was enabled or invoked.
- Generated start/resume response schemas expose approvalPolicy, approvalsReviewer, sandbox and cwd for independent comparison.
- Case-sensitive search for codex/Codex in .github, scripts, server and docs/architecture at baseline scanned 642 files and returned zero matches. This does not audit deployed workers or other branches.
- scripts/ncap_native_codex_probe.py was executed. It initialized a fresh local app-server, then thread/start failed before any turn. Result: blocked, not accepted.

Exact failure: fs sandbox helper failed; bwrap: loopback: Failed to create NETLINK_ROUTE socket: Operation not permitted (JSON-RPC error -32603).

## Repeatable probe and acceptance boundary

Run python scripts/ncap_native_codex_probe.py on an authorized executor supporting the native sandbox helper. It uses a fresh temporary CODEX_HOME with no copied credentials or user config, read-only sandbox, untrusted approval policy, user reviewer, disabled analytics, and no turn/start request. It terminates subprocesses and deletes its temporary directory. It compares the saved thread identity and settings after process restart. A blocked or failed probe exits 1.

The executed result was:
```json
{"schema":"comind.ncap.native-codex-probe.v1","status":"blocked","version":"codex-cli 0.172.0-alpha.2","model_turns_requested":0,"error":"thread/start: sandbox helper cannot create NETLINK_ROUTE socket"}
```

This is a sanitized summary; exact error text is preserved above. No inference was requested. No live approval configuration, credentials, billing or deployments were changed.

A passing empty-session restart would prove only settings/session lifecycle. It would not prove interruption of active model work, codex exec resume parity, per-app tool review, consumer ChatGPT delivery, semantic continuation or always-on operation.

## Sources and architectural decision

Official release notes: https://learn.chatgpt.com/docs/changelog, November 24 Codex CLI 0.172.0.
Native approval and resume facilities are candidate reuse for NCAP/AED. Current execution binding is unverified. The per-tool reviewer feature is not tested by the thread reviewer schema.
Funding lane #590/PR #591 and persistent AED worker owners keep their scope. No modifications to those lanes.

## Continuation and recovery

1. Reconcile deployed executor inventory with this baseline; identify whether Codex CLI is actually invoked.
2. Rerun this probe on a compatible approved isolated executor, preserving JSON output. Host platform/runtime owner resolves nested sandbox availability. Do not disable sandbox enforcement to manufacture a pass.
3. If the empty-session proof passes, use existing FinOps/Compute Router authority and verified funding for a separately bounded active-turn interruption proof. Keep provider-call count and actual cost evidence.
4. Validate exact per-app reviewer configuration against the installed schema and current policy. Security review is required for a live security-boundary change. Schema recognition is insufficient.
5. Before calling a route automated, satisfy AED-APP-002: unattended trigger, interruption, durable recovery, independent receipt and stop control.
6. Record final results in the private canonical Development RunBook when access is available. This public repository checkpoint is not a claim of a RunBook write.

Completion criteria remain open for native recovery acceptance. Rollback: delete this branch or revert the two files; no external runtime state needs rollback.
Cost/latency: local CLI probes only, no model turns requested, 20-second RPC timeout and five-second shutdown timeout per process. Source search and schema generation completed locally.
CE signal: a recommendation previously ended without authorized follow-through. This checkpoint supplies executable verification and explicit failure evidence; future adoption findings must progress through the same bounded verification before returning a recommendation-only status.
