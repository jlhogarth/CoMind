# Foundry Credential Management Service (Test candidate; #672)

This is a server-only Phase 1 boundary. It does not create credentials, grant IAM permissions, expose an endpoint, start workers or replace the current provider configuration. It does not modify the Foundry authority store. The current provider uses existing server bootstrap configuration; integration is a subsequent acceptance gate. No real vault data was used in the local tests.

## Design

Google Secret Manager is primary. A trusted provider bootstrap maps the existing canonical capability identifier to a specific Test secret version and one fixed credential-consuming operation. No caller supplies a secret reference, URL, operation callback, or provider token. The caller supplies only an assignment/agent/attempt identity and capability and vault selection. The canonical authority adapter (not implemented here) must independently authenticate that identity, authorize the exact capability, vault, assignment and attempt, validate Test scope and expiry, and atomically claim a one-use attempt. It must recheck revocation and expiry immediately before consumption; production dispatch/admission and race handling require independent review. No result or exception from the credential-bearing operation is returned. `operation_uncertain` is not retry authorization. The broker cannot prevent a malicious trusted adapter from leaking a credential; do not install unreviewed adapters. Buffer clearing is best effort, not a claim of secure memory erasure; strings in HTTP decoding and authentication libraries may persist.

The Google adapter uses a fixed HTTPS endpoint, Test-only allowlist aligned with the existing Bridge naming policy (`comind-test-fnd-` plus a bounded suffix), numeric version, workload token callback, no redirects, finite HTTP timeout and CRC32C validation. The authenticated token callback must be bound to a scoped Google workload identity and independently tested, not a generic admin token. Never enter or print operator passwords or environment values. Keep the existing read-only audit automation unchanged. No workforce account receives any vault permissions directly.

1Password is retained, not migrated or deleted. The fallback adapter is deliberately absent by default. It may be supplied only by trusted deployment after independent recovery verification, and a new explicitly governed attempt must select it. No auto-fallback on Google failures. No 1Password adapter implementation or live authentication is claimed by this candidate.

## Activation gates (not completed)

1. Verify the current authenticated identity and project ID/number through the protected CoMind Codex runtime; confirm the API remains enabled. Inventory secret metadata only, never payloads. Check cost and quota governance before creating resources.
2. Obtain exact permission scope for a temporary Test-named synthetic secret: provisioning identity can manage only the approved test resource/versions; runtime identity gets Secret Accessor on this secret only; separate verifier validates access and denial to unrelated resources. Review effective inherited roles; no project-wide workforce grants. Existing IAM and billing stay untouched absent the required approvals.
3. Synthetic canary lifecycle: create, add version, use fixed operation, verify checksum/readback via non-secret result, create version 2, verify rollback to 1, disable 2 and verify denial, independent recovery and revocation check, delete the dedicated temporary test resource after verifying ownership. Record receipt and cleanup, no secret value or hashes of actual passwords. Verify audit logging with secret payloads excluded; if data-access logging requires a new cost/authority decision, stop and record it.
4. Implement canonical grant adapter and real provider consumer with independent reviewer; prove concurrency, one-use, grant expiry, stale-version denial, uncertain outcomes, operation output sanitation, and audit receipt integrity against existing Foundry Test execution entry point. Verify worker cannot access vault directly. Reuse current provider registry, provider envelope, funding and review controls. Run integration tests and staged workforce rollout only after approvals; no always-on compute is required.
5. Verify recovery for primary and fallback with independent human-controlled access before migrating credentials. Keep existing operator identity and 1Password untouched until recovery verified and exact rotation plan approved. Keep last-known-good version pinned for rollback; never recreate or delete 1Password merely to reset it.

Official documentation: https://docs.cloud.google.com/secret-manager/docs/best-practices ; https://docs.cloud.google.com/secret-manager/docs/access-secret-version .

Local acceptance: `node --test server/test/foundry-credential-service.test.mjs` uses only synthetic mocked values and fake fetch; no network. Full TypeScript build, CI, live IAM, canonical runtime binding and independent review remain pending.

## Reusable Foundry platform commissioning (not provisioned)

The Google **Workforce Identity Pool Admin** role (`roles/iam.workforcePoolAdmin`) is organization-scoped, intended to administer federated human identities. Do not grant this to agent workers. For external machine identities use **Workload Identity Federation**, already exercised by the GitHub Bridge; `roles/iam.workloadIdentityPoolAdmin` manages pool/provider definitions, not application credentials. Verify existing pool and management identity before requesting any additional grant. Never broaden the pinned Bridge's OIDC trust or move to service-account keys. CoMind's own Workforce Administrator should be a governed control-plane role that can commission, pause, revoke, inspect and assign agents, without impersonating every worker or retrieving all secrets. The exact canonical application authority mapping and independent reviewer authorization require verification before activation.

Reusable commissioning sequence, one shared control plane rather than per-task builds:

| Layer | Reuse or target | Gate / evidence |
| --- | --- | --- |
| Identity | Existing CoMind project, GitHub OIDC Bridge, existing runtime service identity; evaluate separate worker, reviewer, broker and provisioner workload identities | Inventory IAM and principals, prove narrowly scoped roles and no direct worker secret access; review exact changes and rollback |
| Credentials | Secret Manager pinned versions, per-secret IAM, 1Password independent recovery | Synthetic lifecycle, denial and recovery receipts; no actual migration until recovery proof |
| Execution | Existing Foundry runtime and #569 / PR #606; evaluate scale-to-zero Cloud Run Jobs for future bounded task executions after one-shot acceptance | No always-on VM, hard execution timeout, idempotent attempt, cleanup, existing cost control |
| Durable queue | Existing Foundry assignments, renewable leases and Supabase Test records | Reuse persistence; evaluate Pub/Sub or Cloud Tasks only for proven dispatch/retry gap; no second authority registry |
| Artifact supply chain | Existing Artifact Registry and GitHub image pipeline | Digest pin, registry verification, independent review, bounded cleanup |
| Evidence / observability | Existing RunBook, audit export, Monitoring and Alerts; evaluate Cloud Logging/Monitoring for redacted events | Verify receipts, deduplication and retention; assess ingestion costs before activation |
| Governance | Canonical Foundry grants, independent CLEAR, budget admission and revocation | No role can approve its own work, no bypass of Test boundaries; independent evidence for grant/denial/replay/revocation |
| Recovery | Independent human-controlled vault recovery, pinned prior secret versions, resumable assignments, existing audit export | Restore canary without password disclosure; no automated password rotation until separate exact authority |

Official role references: https://docs.cloud.google.com/iam/docs/configuring-workforce-identity-federation and https://docs.cloud.google.com/iam/docs/manage-workload-identity-pools-providers .
