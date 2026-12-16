"""Synthetic test double for the existing AED Intervention Watch boundary."""

from dataclasses import dataclass
from datetime import datetime
import hashlib

from aed_provider_health import digest, ExecutionEvidence
from .fixtures import RULE


@dataclass(frozen=True)
class WatchState:
    """Mocked current AED readback, independent of archived request evidence."""
    expected_to_progress: bool = True
    post_deadline_monitor_healthy: bool = True
    accepted_progress_after_deadline: bool = False
    recovery_in_progress: bool = False
    intentionally_waiting: bool = False
    observed_after_baseline: bool = True


def verified_request(path, validate):
    execution_id, rows, _ = validate(path)
    row = rows[0]
    return ExecutionEvidence(
        execution_id, row["sequence"], digest(row), RULE.organization, RULE.project,
        row["provider"], "synthetic-model", "standard", int(datetime.fromisoformat(row["at"]).timestamp()),
    )


class Watch:
    """Represent eligibility and the verified claim for a synthetic missed-deadline scenario."""

    def __init__(self):
        self.claims = {}
        self.alerts = []

    def run(self, execution, state, claim_readback=True):
        if (
            execution is None
            or not state.observed_after_baseline
            or not state.expected_to_progress
            or not state.post_deadline_monitor_healthy
            or state.accepted_progress_after_deadline
            or state.recovery_in_progress
            or state.intentionally_waiting
        ):
            return "suppressed"
        token = hashlib.sha256(execution.execution_id.encode("utf-8")).hexdigest()
        source_ref = f"comind:aed-intervention-alert:{execution.project}:{token}"
        if source_ref in self.claims:
            return "suppressed"
        self.claims[source_ref] = execution.evidence_sha256
        if not claim_readback:
            return "suppressed"
        self.alerts.append({
            "source_ref": source_ref,
            "execution_id": execution.execution_id,
            "sequence": execution.sequence,
            "severity": "S2",
            "evidence": execution.evidence_sha256,
            "next_action": "Inspect the exact run and reconcile the latest checkpoint.",
        })
        return "alerted"
