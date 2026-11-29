# Recovery-state contract

Output these fields, using `unknown` when evidence is absent:

| Field | Meaning |
| --- | --- |
| objective, lane | Goal, issue, branch, PR and owner. |
| source_readback | URI, observed time, revision or SHA, access and trust. |
| checkpoint | Last proven stage, exact tested commit/tree and tests. |
| effects | Completed, incomplete and ambiguous effects; IDs and duplicate risk. |
| discrepancies | RunBook versus remote head, CI, provider and owner. |
| confidence | Per-fact and overall `verified`, `mixed` or `uncertain`. |
| recovery_state | `ready`, `partial`, `blocked`, `uncertain` or `complete`. |
| continuation | Smallest safe step, prerequisites and verification. |
| authority | Tier, permission, cost boundary and pending approval. |
| provenance | Recovery event and predecessor/successor capsule references, or pending status. |

Confirmed remote write plus missing journal means reconcile once without replay. An unknown effect requires receipt query or block. Changed PR head requires evidence for the new head. Ownership conflicts block competing writes. Missing permission blocks only dependent operations. In read-only demonstrations mark any recovery record proposed, not persisted.
