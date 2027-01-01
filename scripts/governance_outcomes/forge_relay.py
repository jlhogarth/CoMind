"""Read-only handoff proposal for the existing Test conversation-return outbox.

Inputs are independently read projections, not caller-supplied authorization.
This module neither provides a transport nor queues/sends a message.
"""
import hashlib
import json
import re
from datetime import datetime
from uuid import UUID

_SHA = re.compile(r"[0-9a-f]{64}")
_REV = re.compile(r"[0-9a-f]{40}")


def _uuid(value):
    return isinstance(value, str) and str(UUID(value)) == value


def _hash(pattern, value):
    return isinstance(value, str) and bool(pattern.fullmatch(value))


def _run(value):
    return type(value) is int and value > 0


def _timestamp(value):
    if not isinstance(value, datetime) or value.utcoffset() is None:
        raise ValueError("expected timezone-aware timestamp")
    return value


def propose(enrollment, output, review, destination, delivery, *, now):
    """Return (decision, metadata), with no credentials or private output body.

    The delivery projection must cover both the existing outbox and independent
    consumer reconciliation. A missing projection is never evidence of absence.
    """
    hold = lambda reason: ("hold", reason)
    try:
        task, origin, revision = (enrollment[k] for k in ("task", "origin", "revision"))
        if not _uuid(task) or not _uuid(origin) or not _hash(_REV, revision):
            return hold("invalid immutable binding")
        if destination != {"scope": "test", "origin": origin, "exact_binding": True}:
            return hold("destination not verified")
        if enrollment.get("scope") != "test":
            return hold("not Test")
        author, reviewer = enrollment["author_run"], enrollment["reviewer_run"]
        if not _run(author) or not _run(reviewer) or author == reviewer:
            return hold("reviewer not independent")
        artifact = output["digest"]
        if (not _hash(_SHA, artifact) or type(output.get("epoch")) is not int or output["epoch"] < 1
                or any(row.get("task") != task or row.get("revision") != revision
                       for row in (output, review))
                or output.get("author_run") != author or review.get("author_run") != author
                or review.get("reviewer_run") != reviewer or review.get("digest") != artifact
                or review.get("qualified") is not True or review.get("verdict") != "ACCEPT"):
            return hold("missing exact accepted review")
        proposal = {"task": task, "origin": origin, "digest": artifact}
        key = hashlib.sha256(json.dumps(
            ["foundry-test-return-v1", task, origin],
            separators=(",", ":")).encode()).hexdigest()
        if (delivery.get("key") != key or delivery.get("exact_readback") is not True
                or type(delivery.get("occurrences")) is not int):
            return hold("delivery must be reconciled")
        count = delivery["occurrences"]
        state = delivery.get("state")
        if (state == "delivered" and count == 1 and delivery.get("message_id")
                and delivery.get("digest") == artifact
                and delivery.get("independent") is True
                and _uuid(delivery.get("destination"))):
            # Consumer readback of actual destination, never requested routing.
            if delivery["destination"] != origin:
                return ("alternate delivered", key)
            return ("already delivered", key)
        if (state != "absent" or count != 0 or delivery.get("message_id")
                or delivery.get("digest") is not None or delivery.get("destination") is not None):
            return hold("pending or ambiguous delivery; reconcile before retry")
        if (enrollment.get("active") is not True or enrollment.get("paused") is not False
                or enrollment.get("revoked") is not False
                or not _timestamp(enrollment["issued_at"]) <= _timestamp(now) <
                _timestamp(enrollment["expires_at"])):
            return hold("no current delivery authority")
        return ("eligible for outbox", dict(proposal, key=key))
    except (AttributeError, KeyError, TypeError, ValueError):
        return hold("incomplete or invalid evidence")


def propose_recovered(enrollment, output, review, destination, delivery, *,
                      native_binding, native_candidate, now):
    """#646 recovery path into the existing return proposal; no new outbox.

    native_binding must come from the independent canonical broker readback.
    native_candidate is metadata from the trusted observer, never authority.
    The canonical stored author output and independent review remain mandatory.
    """
    keys = ("task", "origin", "revision", "request", "grant", "author_run",
            "reviewer_run", "epoch", "native_task_id", "native_server_id",
            "native_principal")
    try:
        if (native_binding.get("scope") != "test"
                or native_binding.get("exact_readback") is not True
                or set(native_candidate) != set(keys) | {"digest"}
                or any(native_binding[k] != native_candidate[k] for k in keys)
                or any(native_binding[k] != enrollment[k] for k in
                       ("task", "origin", "revision", "request", "grant", "author_run", "reviewer_run"))
                or not all(_uuid(native_binding[k]) for k in ("request", "grant"))
                or any(not isinstance(native_binding[k], str) or
                       not 0 < len(native_binding[k]) <= 512 for k in
                       ("native_task_id", "native_server_id", "native_principal"))
                or type(native_binding["epoch"]) is not int
                or type(native_candidate["epoch"]) is not int
                or native_binding["epoch"] != output["epoch"]
                or native_binding["grant"] != output["grant"]
                or native_candidate["digest"] != output["digest"]):
            return ("hold", "native candidate not reconciled to canonical artifact")
    except (AttributeError, KeyError, TypeError, ValueError):
        return ("hold", "missing native binding or candidate")
    return propose(enrollment, output, review, destination, delivery, now=now)
