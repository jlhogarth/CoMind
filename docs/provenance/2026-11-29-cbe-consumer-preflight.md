# CBE Test consumer preflight

Issue #607; parent #491 and live recovery acceptance #598. T1 isolated reversible code under existing L4A. No credential renewal, provider write, deployment or authority change in this repair.

The live recovery attempt found that the producer could create tasks and returns while all consumer principals were expired. Readiness was repaired separately in #602/#603. This repair rejects the governed Test proof before pool construction unless both intended owner principals are enabled, COMIND-scoped and valid beyond a two-minute proof window. It preserves the API startup and readiness behavior.

Verification: Node 24 TypeScript build and six focused config, readiness and preflight tests passed locally. The actual proof script was launched in separate processes with synthetic expired, disabled, wrong-project and missing-owner configurations. Each rejected with the explicit consumer preflight error and no database lookup error or output. A boundary test requires validity beyond the full two-minute window. These are isolated regressions; no additional live provider recovery is claimed.

Retry reconciliation also verified that the Railway redundant staged source pin was discarded through the dashboard. Both displayed commit values matched, and independent connector readback now reports no staged patch while the accepted deployment remains unchanged. Cloudflare's connector recovered access and listed four Workers, including the synthetic Test ingestion route. Its storage/withdrawal/replay acceptance remains separate from the owner-recorded missing Turnstile browser POST. Neither current access nor these regression tests establishes fully automated operation.

Rollback: revert the preflight check and helper. Source adoption stays in the CBE owning branch. Overhead is an in-memory scan of the existing bounded principal list. No new dependency, secret, service, model request or Production mutation.
