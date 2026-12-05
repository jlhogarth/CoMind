"""Offline, project-scoped OpenAI HTTP error-rate notification consumer."""

from contextlib import closing, contextmanager
from dataclasses import dataclass
import hashlib
import json
import math
import re
import sqlite3

ID = re.compile(r"[A-Za-z0-9_.:@<>+-]{1,200}", re.ASCII)
TYPES = {"health.alert.triggered": "triggered", "health.alert.resolved": "resolved"}


def identifier(value):
    if not isinstance(value, str) or not ID.fullmatch(value):
        raise ValueError("invalid reference")
    return value


def digest(value):
    encoded = json.dumps(value, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


@dataclass(frozen=True)
class Rule:
    organization: str
    project: str
    rule_id: str
    http_status: int = 500
    threshold: float = 0.05
    window_minutes: int = 15


@dataclass(frozen=True)
class Transition:
    phase: str
    occurred_at: int
    started_at: int
    ended_at: int
    model: str | None
    service_tier: str | None
    value: float
    requests: int
    errors: int


def normalize(detail, rule):
    """Validate documented snapshot fields for the pilot's exact rule and scope."""
    if detail["object"] != "health.alert" or detail["alert_rule_id"] != rule.rule_id:
        raise ValueError("notification outside the configured rule")
    dimensions = detail["dimensions"]
    if dimensions["project_id"] != rule.project or dimensions["http_status"] != rule.http_status:
        raise ValueError("notification outside the configured traffic group")
    phase = detail["type"]
    occurred = detail["occurred_at"]
    start, end = detail["window"]["started_at"], detail["window"]["ended_at"]
    measure = detail["measurement"]
    requests, errors, value = measure["request_count"], measure["error_count"], measure["value"]
    if (
        phase not in TYPES.values()
        or any(type(t) is not int or t < 0 for t in (start, end, occurred))
        or end > occurred
        or end - start != rule.window_minutes * 60
        or measure["type"] != "error_rate"
        or measure["threshold"] != rule.threshold
        or type(requests) is not int
        or type(errors) is not int
        or requests < 100
        or not 0 <= errors <= requests
        or type(value) not in (int, float)
        or not math.isclose(value, errors / requests, rel_tol=1e-6, abs_tol=1e-9)
        or (phase == "triggered") != (errors / requests > rule.threshold)
    ):
        raise ValueError("invalid error-rate transition")
    model = dimensions["model"]
    tier = dimensions["service_tier"]
    if model is not None:
        identifier(model)
    if tier is not None:
        identifier(tier)
    return Transition(phase, occurred, start, end, model, tier, errors / requests, requests, errors)


@dataclass(frozen=True)
class ExecutionEvidence:
    execution_id: str
    sequence: int
    evidence_sha256: str
    organization: str
    project: str
    provider: str
    model: str | None
    service_tier: str | None
    provider_request_at: int


def correlation(transition, rule, evidence):
    """Describe overlap using caller-verified AED evidence. Expose no execution identifiers."""
    matches = {
        row.execution_id
        for row in evidence
        if row.organization == rule.organization
        and row.project == rule.project
        and row.provider == "openai"
        and transition.started_at <= row.provider_request_at < transition.ended_at
        and (transition.model is None or row.model == transition.model)
        and (transition.service_tier is None or row.service_tier == transition.service_tier)
    }
    if len(matches) > 1:
        return "ambiguous"
    return "context_only" if matches else "none"


class ProviderLedger:
    """Store transport receipts and immutable provider transitions in a local SQLite file."""

    def __init__(self, path, rule):
        self.path = path
        self.rule = rule
        self.scope = digest([rule.organization, rule.project, rule.rule_id, rule.http_status])
        with closing(sqlite3.connect(path)) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS delivery (
                    scope TEXT, channel TEXT, transport_id TEXT, envelope TEXT, outcome TEXT,
                    PRIMARY KEY (scope, channel, transport_id)
                );
                CREATE TABLE IF NOT EXISTS transition (
                    scope TEXT, traffic_group TEXT, occurred INTEGER, detail TEXT,
                    PRIMARY KEY (scope, traffic_group, occurred)
                );
                CREATE TABLE IF NOT EXISTS notification (
                    scope TEXT, notification_id TEXT, transition_digest TEXT,
                    PRIMARY KEY (scope, notification_id)
                );
            """)

    @contextmanager
    def transaction(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            yield db

    def reserve(self, channel, transport_id, envelope):
        key = (self.scope, channel, identifier(transport_id))
        with self.transaction() as db:
            db.execute("INSERT OR IGNORE INTO delivery VALUES (?, ?, ?, ?, 'pending')",
                       (*key, envelope))
            existing, outcome = self.receipt(db, key)
            if existing != envelope:
                raise ValueError("conflicting transport delivery")
        return key, outcome

    @staticmethod
    def receipt(db, key):
        return db.execute(
            "SELECT envelope, outcome FROM delivery WHERE scope=? AND channel=? AND transport_id=?",
            key,
        ).fetchone()

    @staticmethod
    def set_outcome(db, key, status):
        db.execute("UPDATE delivery SET outcome=? WHERE scope=? AND channel=? AND transport_id=?",
                   (status, *key))
        return status

    def record_problem(self, key, status):
        with self.transaction() as db:
            _, outcome = self.receipt(db, key)
            if outcome in ("applied", "late", "duplicate_transition"):
                return "duplicate_delivery"
            return self.set_outcome(db, key, status)

    def email(self, message_id, dashboard_detail):
        """Import a normalized email receipt backed by the matching dashboard history."""
        detail = normalize(dashboard_detail, self.rule)
        key, _ = self.reserve("email", message_id, digest(detail.__dict__))
        return self.apply(key, detail)

    def webhook(self, webhook_id, event, mock_detail_status, mock_detail=None):
        """Replay an already authenticated synthetic envelope and a mocked detail response."""
        phase = TYPES.get(event["type"])
        if event["object"] != "event" or phase is None:
            raise ValueError("unsupported health event")
        notification_id = identifier(event["data"]["id"])
        key, outcome = self.reserve("webhook", webhook_id, digest([
            identifier(event["id"]), notification_id, phase,
        ]))
        if outcome in ("applied", "late", "duplicate_transition"):
            return "duplicate_delivery"
        if mock_detail_status in (401, 403):
            return self.record_problem(key, "detail_permission_missing")
        if mock_detail_status == 404:
            return self.record_problem(key, "detail_unavailable")
        if mock_detail_status == 429 or 500 <= mock_detail_status <= 599:
            return self.record_problem(key, "detail_temporarily_unavailable")
        if mock_detail_status != 200 or mock_detail is None:
            raise ValueError("unsupported mock detail result")
        if mock_detail["id"] != notification_id or mock_detail["type"] != phase:
            raise ValueError("detail identity does not match the envelope")
        return self.apply(key, normalize(mock_detail, self.rule), notification_id)

    def apply(self, key, detail, notification_id=None):
        traffic_group = digest([detail.model, detail.service_tier])
        content = json.dumps(detail.__dict__, separators=(",", ":"), sort_keys=True)
        snapshot_digest = digest(detail.__dict__)
        with self.transaction() as db:
            _, outcome = self.receipt(db, key)
            if outcome in ("applied", "late", "duplicate_transition"):
                return "duplicate_delivery"
            if notification_id:
                db.execute("INSERT OR IGNORE INTO notification VALUES (?, ?, ?)",
                           (self.scope, notification_id, snapshot_digest))
                matched = db.execute(
                    "SELECT transition_digest FROM notification WHERE scope=? AND notification_id=?",
                    (self.scope, notification_id),
                ).fetchone()
                if matched != (snapshot_digest,):
                    raise ValueError("conflicting notification snapshot")
            existing = db.execute(
                "SELECT detail FROM transition WHERE scope=? AND traffic_group=? AND occurred=?",
                (self.scope, traffic_group, detail.occurred_at),
            ).fetchone()
            if existing:
                if existing != (content,):
                    raise ValueError("conflicting transitions at the same provider time")
                return self.set_outcome(db, key, "duplicate_transition")
            previous = db.execute(
                "SELECT max(occurred) FROM transition WHERE scope=? AND traffic_group=?",
                (self.scope, traffic_group),
            ).fetchone()[0]
            db.execute("INSERT INTO transition VALUES (?, ?, ?, ?)", (
                self.scope, traffic_group, detail.occurred_at, content,
            ))
            status = "late" if previous is not None and detail.occurred_at < previous else "applied"
            return self.set_outcome(db, key, status)

    def latest(self, model=None, service_tier=None):
        with closing(sqlite3.connect(self.path)) as db:
            row = db.execute(
                "SELECT detail FROM transition WHERE scope=? AND traffic_group=? "
                "ORDER BY occurred DESC LIMIT 1",
                (self.scope, digest([model, service_tier])),
            ).fetchone()
        return Transition(**json.loads(row[0])) if row else None
