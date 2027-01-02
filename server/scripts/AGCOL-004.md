# AGCOL-004 private Test draft audit

Issue #643. T2 because the source discussion includes cross-agent data. This is a read-only consumer. The first exercise used operator-assisted Platform sessions and recorded proposals in the canonical Foundry discussion. Never promote a proposal to a decision, an automated execution or proof of recipient consumption.

## Run

From the server directory after building, run `node --test test/agcol-004.test.mjs`. For a private Test snapshot run `node scripts/agcol-004-audit.mjs "$ROSTER_FILE" "$EVENTS_FILE" "$PLATFORM_PROJECT"`. Read both JSON arrays from one trusted isolated Test transaction. Restrict them to the same authorized organization, active project, open discussion and its participants. Do not commit snapshots or provider identifiers. Resolve the platform project independently against the approved Test account. Check session IDs and message bodies against provider readbacks before accepting the resulting SHA-256 manifest. The digest identifies a body and does not authenticate its author.

## Integration

The roster query returns project_id, deliberation_id, participant_id, profile_id, display_name, task_id, status and brief from the scoped task description. Events contain name, id, claim and evidence_refs in order (provider session URL, issue, relay provenance, task, agent, then direct predecessor event IDs). Only one proposal per participant is valid for this exercise. A changed snapshot needs reconciliation. Dissent appears in draft text and requires independent classification before formal disposition.

For a governed read, register draftAdapter with the existing FoundryAdapterRegistry as agcol_004_draft_read. Bind the trusted snapshot to the exact run, organization and Test project. Use verifyDrafts with AGCOL-002 host dependencies for leases, exact scoped authorization decisions and independent evidence verification. The host must enforce isolated C1 read on each task target and check the approved snapshot digest before release. Never register this as a provider dispatcher. No model calls, key storage, delivery or external writes are implemented here. An interrupted provider call must be reconciled by session before any repeat. Stop by aborting the host signal, withdrawing temporary grants and retaining immutable evidence. Revert these files to withdraw this consumer.
