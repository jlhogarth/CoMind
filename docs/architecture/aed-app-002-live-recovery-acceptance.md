# AED-APP-002 | Live integration interruption and recovery acceptance

Issue: https://github.com/jlhogarth/CoMind/issues/598
Authority: Joseph's November 29, 2026 direction, existing L4A bounded Development/Test.
Classification: T2 for bounded provider writes and shared evidence, T1 for registry code. No Production or paid activation.

## Acceptance rule

An integration is not called automated merely because it has a successful deployment, scheduled configuration, passing unit tests, transport acceptance, or a heartbeat. Its route must show a live unattended trigger, a controlled interruption while work is in flight, a restart or independent worker taking over from durable state, exactly-once or safely idempotent effect, an independent consumer receipt, a stop/rollback control, and evidence that can be retrieved later. A one-shot proof establishes only its stated scenario.

The machine-readable [registry](../evidence/aed-app-002-live-recovery-registry.json) deliberately separates `recoveryProofStatus` from `automated`. A scenario may be verified while `automated=false`. The CI validator rejects a true automation claim without a live service, verified scenario, unattended trigger, restart and consumer receipts, and stop control. The validator checks fields, not the truth of a provider receipt; independent readback is still required.

## Evidence readback on November 29

| Route | Observed state | Interruption and recovery | Acceptance |
| --- | --- | --- | --- |
| RDEP GitHub Actions, Crossref, Supabase Test, PM consumer | Hosted run [46236016854](https://github.com/jlhogarth/CoMind/actions/runs/46236016854) completed both jobs | Job 141262106084 recorded expected process exit at 07:00:54 UTC and fresh-process `RDEP-001_HOSTED_RESUME` at 07:00:55. Separate runner job 141262175882 emitted `RDEP-001_PM_CONSUMER_ACK` at 07:01:09 with the same DOI, reference and PM link, delivery count one. Independent Supabase SQL readback returned complete/synced and count one. | Verified one-shot recovery scenario; persistent unattended automation unproved. |
| Canonical Google Docs RunBook append | Native document readback | Before write, marker `AED-APP-002-DRIVE-20261129-01` absent. The client discarded the provider acknowledgment after one append. A separate document read found exactly one proof-entry paragraph beginning with that marker at revision `AHj4eMQMECJxsy0NVFPN2CY2bhPYNOsaeiyHV5wEOAExZq4D9CXLjSyy3tQa7jJKM-mkslbYe9XhwHlvGttS2B1zijFEWgE9a3JQ2l-Ww3M`. A later read still found one proof entry; other RunBook notes cite its marker. No replay was performed. | Verified client acknowledgment-loss scenario only. No real network failure, restart, or unattended scheduler proof. |
| Railway AED return Test service | Live isolated Test API | Two owner-bound returns survived producer exit 75 and API instance replacement. HTTPS consumers verified integrity, ownership isolation and idempotent acknowledgment; a separate DB process confirmed one ACK event per return. | Verified fallback API scenario; ChatGPT consumer wake and continuous dispatch unproved. |
| Railway Test Postgres | Online with persistent volume | No controlled database/worker restart and replay in this lane. | Unproven, owner #569. |
| Railway RunBook scheduler and CBE acceptance | Staged changes and no deployments in acceptance environment | Cannot run a live recovery proof on staged-only services. | Unproven, owners #555/#489. |
| Vercel Activity HUD / GER Test preview | READY deployment `dpl_2UbrYJj5ikb5dmskB1fsReEzECzD` from November 24 | Current protected endpoint and signed-consent interruption were not exercised. | Unproven; T3 security-control owner #584. |
| Cloudflare Worker routes | Connector returned `UNAUTHORIZED` and required reauthentication; Founder reports reconnect failed | No current authenticated inventory or controlled failure injection. | Unknown live state and unproven recovery; owner #542. |

The Render workspace currently lists no services. Vercel's `co-mind` project has recent ERROR deployments and no READY deployment returned by a filtered read; it was not counted as a live route. The inventory is limited to the provider routes inspected here. It is not a census of every historical CoMind module or every connected account. A newly discovered live route must be added with its owner and proof status before making a broad automation claim. Historical evidence must not be promoted to current status without live readback.

## Safe next proofs

1. CBE/AED-CRP owner: create a stable return ID and exact registered origin, interrupt the active worker after durable queueing, restart a distinct worker, independently read both the outbox state and the intended conversation's response. Reject cross-origin delivery and duplicate replay.
2. Foundry/AED owner: verify actual persistent Temporal and Foundry worker binding, interrupt a leased Test task, recover under fencing without a ChatGPT turn, and read one semantic completion from the canonical ledger and consumer.
3. DRB owner: deploy the existing staged Test scheduler only after cost and authority gates, miss or interrupt one scheduled slot, recover idempotently, and read the due-slot receipt from the protected Console and RunBook.
4. Cloudflare owner: restore a supported authenticated inspection path, inventory exact live route and owner, then inject a safe Test failure with rollback and independent readback. Do not assume an expired connector session proves a Worker outage.

Each owner lane retains its issue/branch/PR and credentials. This cross-cutting registry records status, validates claims, and does not mutate another lane's runtime. Do not restart an online service merely to report a health recovery without an in-flight operation and consumer receipt.

## November 29 live fallback successor evidence

Operation `AED-APP-002-RAILWAY-RECOVERY-20261129-01` initially failed HTTPS retrieval with 401 because both Test principals expired on November 24. Existing Test principal IDs and COMIND scope were retained during a short 30-minute credential rotation. Provider-confirmed instance replacement preserved both staged records. Correct owners retrieved matching SHA-256 digests; unauthenticated requests received 401 and cross-owner requests404. Receipt replay produced one durable acknowledgment event per return. [Full live readback](https://github.com/jlhogarth/CoMind/issues/598#issuecomment-7264662578).

The same test found false positive readiness: the service reported ready with expired credentials. [PR #603](https://github.com/jlhogarth/CoMind/pull/603) repaired that predicate and passed six hosted checks. Live deployment health returned503 with expired credentials, then the same code succeeded after bounded renewal. Accepted Test deployment `5779b92d-3100-4b09-bb8b-42f85751db68` pins revision `1376f5bba2220055a48d5c83bafb29b72777cf13`. The later Test credentials expire at `2026-11-30T02:18:32.360Z`; this is bounded acceptance, not verified continuous credential renewal.

The staged-deploy tool returned no result twice during environment loss. Authoritative readback showed no applied patch. After verifying the project contained only Test, the supported direct source-pin route deployed successfully. Redundant staged patch `ebb3d766-6f48-448e-95a0-bdeceaa23ad0` remains limited to the already-live source pin, with no exposed native discard operation. The current executor/browser is unavailable, so no unobserved cleanup or further consumer action is claimed. [Deployment readback](https://github.com/jlhogarth/CoMind/issues/602#issuecomment-7266471495).

The registry now has three narrowly verified scenarios among eight inspected routes. All automation flags remain false. Other owner lanes retain the original unproved states; the Foundry isolated local Temporal restart proof is separate from hosted worker readiness.
