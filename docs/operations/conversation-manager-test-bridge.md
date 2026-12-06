# CoMind Conversation Manager Test bridge

[Issue #630](https://github.com/jlhogarth/CoMind/issues/630) connects the existing CoMind Bounded Test Platform agent to AED-007. It reads the approved aggregate execution projection, samples observation freshness between sessions, and writes bounded evidence and delivery receipts in the isolated CoMind Foundry Test database. It calls the documented Agents API session and event routes. It has no public listener.

## Owner and data scope

The AED evidence source remains owned by #540. The Test runtime owner enrolls each exact Platform session with its agent, expiration and response count. The worker reads enrollment but cannot grant or extend it. The source role returns an aggregate with observation time, count and last source/ingest times. It cannot read AED events, transcripts, or execution rows. A second role can update the latest coverage snapshot and append a result and a monitor gap, where that scope is active. It cannot delete receipts, modify the serialized result, manipulate approvals, modify user work, or assert current liveness from older evidence.

`get_monitor_coverage` supports the enrolled Platform session and AED Test coverage. The other existing read definitions receive an explicit unavailable result until their owners bind them. The `record_monitor_gap` definition is exported as `monitorGapFunction` from the runner; it accepts only `aed_test` and records the server-observed finding. The tool result is present only after the observation and its receipt commit in the same transaction. A provider session left in Action required needs its matching application result before it can resume.

## Install and commission in Test

1. Verify the primary CoMind project is the authorized AED Test source for this aggregate and use its direct PostgreSQL connection to apply `db/operations/conversation_manager_test_source.sql`. Apply `db/operations/conversation_manager_test_runner.sql` separately to the dedicated CoMind Foundry Test project. Run both corresponding scripts in `db/verification`. The scripts create NOLOGIN roles. Keep them disabled until TLS, scoped credential custody, expiry, and worker binding are ready. Avoid any concurrent staged Railway patch.
2. In the approved private Test host, use build context `server` and `Dockerfile.conversation-manager`. Provide these names through the runner's secret store. The runner checks the exact Test hostnames, users and TLS roots. Connection strings use the direct project endpoint and a credential encoded as URL user info. Do not supply TLS or driver overrides in the query string.

   | Setting | Required binding |
   | --- | --- |
   | `COMIND_MANAGER_TEST_ONLY` | The literal `true`. |
   | `COMIND_MANAGER_STOP_AT` | An authorized UTC deadline within 24 hours. The process drains at cutoff or SIGTERM. |
   | `COMIND_MANAGER_SOURCE_DATABASE_URL`, `COMIND_MANAGER_SOURCE_CA` | Direct scoped AED Test reader and provider CA. |
   | `COMIND_MANAGER_STORE_DATABASE_URL`, `COMIND_MANAGER_STORE_CA` | Direct scoped Foundry Test worker and provider CA. |
   | `COMIND_MANAGER_OPENAI_API_KEY` | A short-lived key for the existing CoMind Bounded Test project, authorized for retrieving enrolled sessions and submitting Function results. |

3. Verify the Platform agent definition and open one fresh Test session with a spend cap at or below $0.25. The Test operator inserts the exact session into `comind_manager_test.enrollment` for this agent, with the smallest useful result count and a cutoff that covers the test. The runner reads only active, matching enrollment. It refuses dispatch when the Platform cap or usage is missing, outside scope, or exhausted. Provider limits are estimates. Verify the project control and current funding independently.
4. Start one replica with no inbound networking and a platform cutoff/stop procedure independent of the process. Request `get_monitor_coverage` in the enrolled session, then close the initiating tab. Verify one real source result, its exact provider call and turn, the stored result, and resumed output. Repeat with one authorized gap recording and verify a single committed row. Verify denied wrong-agent, disabled, expired or unrelated session scope.
5. Interrupt a worker between receipt commit and provider dispatch. Start its replacement with the same configuration and reconcile the original pending action. A PostgreSQL lock serializes the same session across overlapping workers. The runner re-reads provider state and uses one stable idempotency key with a durable two-attempt budget. A call that disappeared without an observed successful POST remains `cleared_without_receipt`. Use native traces or an independent API reader to verify the actual Function output and resumed turn separately.
6. Disable the test enrollment, stop the isolated service, revoke the scoped credentials, and verify deployments and charges. Preserve receipts. Only report the route as automated after the hosted start, interruption, recovery, receiver readback and stop evidence are recorded. A saved agent, Dockerfile, SQL readback, or CI fixture proves its own stage.

The 30-second worker loop performs deterministic sampling and does not start turns. Only supplying a result for an explicitly enrolled pending call can resume inference. One restart-safe worker on the scoped host is the initial trial. Longer operation needs a verified cost envelope and a fresh cutoff.

- [Agents API Functions and provider result protocol](https://developers.openai.com/api/docs/guides/agents-api/tools/functions)
- [AED-007 evidence owner](https://github.com/jlhogarth/CoMind/issues/540)
- [Foundry Test host owner](https://github.com/jlhogarth/CoMind/issues/569)
