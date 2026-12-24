# FOUNDRY-OPS-001: reset window and AED Test worker cutoff

Owner: [issue #569](https://github.com/jlhogarth/CoMind/issues/569). The founder requested a bounded continuous AED window ending at the first saved reset. The latest allowable cutoff for this request was November 30, 2026, 1:53 p.m. EST (`2026-11-30T18:53:00Z`), based on the current sprint and saved-reset task. The expiry is an upper bound for a run, not evidence of redemption. No reset action was taken.

Tier T1 for reversible code and isolated verification under L4A. Any hosted activation is a separate T2 operation requiring verified Test authority, cost capacity and independent stop/readback. Baseline main `4302a4ccb7815e13376a528725138bc2776d04fc`.

## Freshness and activation disposition

The authorized Railway Test project contains the AED return API and Postgres only. A staged return API commit pin belongs to the return lane. Neither deployment is an AED worker or Temporal server. The current provider binding does not establish an isolated Foundry claim identity, CLEAR facts, or a hosted stop route. The available usage checkpoint is historical and does not verify a current compute cap or the usable spend envelope for continuous hosting. The existing CRP fallback is not enrolled in this operation. Activation remained off. No provider settings, credentials, database, or deployment were changed.

## Implemented isolation and stop behavior

The new liveness worker reuses the AED liveness workflow and heartbeat activity. It requires explicit Test mode, a dedicated prefixed queue, local or private Railway Temporal address and a finite UTC deadline. The registered workflow and activity surface excludes database claims, fenced recovery, and model dispatch. Use `node dist/aed-temporal/liveness-test-main.js` from the built server tree only in an approved isolated environment.

The process begins draining six seconds before the configured deadline, accepts an operator termination signal, and has a cutoff watchdog. Startup rejects missing, invalid, expired or impractically close deadlines. The operator must keep the same absolute deadline across any restart and configure the provider to stop and independently verify both worker and Temporal runtime at the end of a hosted window. This process guard does not remove infrastructure or prove provider billing stopped.

## Executed evidence

Node 24.22.3, Temporal CLI 1.9.1, SQLite-backed loopback Temporal, SDK 1.25.0. The CLI tarball SHA-256 was `09a0326a51db84d02735e53542b9ebd8c4758daf47482a9ab0abce15844e60d5`, matching the prior isolated proof.

- TypeScript build passed.
- Real timer workflow `aed-liveness-cutoff-c3855402-e81e-4070-baa0-6257fbe0218e` completed. Independent child-process exit was `2026-11-30T04:25:03.553Z`, before the configured `2026-11-30T04:25:09.475Z` cutoff. Expired restart and wrong queue were rejected. Heartbeat did not create semantic progress. Zero model requests.
- Existing Temporal Signal, timer and same-run replay proof passed. Both local processes stopped and the temporary database was removed.
- The existing AED-002B hosted workflow is manually disabled. The PR leaves its configuration alone. Reproduce the local proof with a loopback Temporal 1.9.1 development server and `timeout 45s node test/aed-liveness-test-window.integration.mjs` from `server/` after building.

## Continuation and rollback

Reuse #569 to bind the dedicated worker and Temporal service only after proving an isolated canonical Test task route, valid scoped claim/CLEAR authorization, included or explicitly bounded funding, and provider-level timed stop. Prove one independent autonomous task, interruption/recovery and terminal readback before widening the window. Liveness alone is insufficient to accept always-on AED. Rollback reverts the branch files. There are no infrastructure or schema effects to reverse. Runtime overhead is one clock check per test activity and fixed process timers. No new paid commitment or policy exception.
