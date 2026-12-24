"""Synthetic provider data. No accounts, transport, credentials or actual workload."""

from aed_provider_health import Rule

RULE = Rule("org_synthetic_aed", "proj_synthetic_aed", "alertrule_synthetic_aed")
START = 1796428800


def detail(phase, at=START, suffix=None, model=None, tier=None):
    errors = 6 if phase == "triggered" else 5
    return {
        "id": f"alertnotif_synthetic_{suffix or phase}",
        "object": "health.alert",
        "type": phase,
        "occurred_at": at,
        "alert_rule_id": RULE.rule_id,
        "dimensions": {
            "project_id": RULE.project, "model": model, "service_tier": tier,
            "http_status": RULE.http_status,
        },
        "window": {"started_at": at - 900, "ended_at": at},
        "measurement": {
            "type": "error_rate", "value": errors / 100, "threshold": RULE.threshold,
            "request_count": 100, "error_count": errors,
        },
    }


def envelope(snapshot, event_id=None):
    return {
        "id": event_id or "evt_synthetic_" + snapshot["type"],
        "object": "event",
        "type": "health.alert." + snapshot["type"],
        "created_at": snapshot["occurred_at"] + 20,
        "data": {"id": snapshot["id"]},
    }
