"""T1 contract adapter for pinned Agents beta history and async ingress.

No provider client, session creation, executor, or approval authority. Caller
supplies independently authenticated canonical projection and signature verifier.
"""
import json
from runtime import digest
from persistence import save, restore

EVENT = "agent.session.async_action_requested"


def history_input(items, expected_digest, completed_calls):
    """Project approved visible text and paired completed calls, never replay tools.

    Canonical digest and completed-call receipts are read by the host, not
    supplied by the provider. Developer instructions require a separate policy
    projection and are deliberately outside this first contract.
    """
    if not isinstance(items, list) or not items or len(items) > 256 or digest(items) != expected_digest:
        raise ValueError("history not reconciled")
    calls, outputs, result = {}, set(), []
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("invalid item")
        kind = item.get("type")
        if kind == "message":
            role = item.get("role")
            permitted = {"type", "role", "content"} | ({"phase"} if role == "assistant" else set())
            if (role not in ("user", "assistant") or not set(item) <= permitted
                or not isinstance(item.get("content"), str) or not 0 < len(item["content"]) <= 16000
                or ("phase" in item and item["phase"] not in ("commentary", "final_answer", None))):
                raise ValueError("unapproved message projection")
        elif kind == "function_call":
            if (set(item) != {"type", "call_id", "name", "arguments"}
                or not all(isinstance(item[k], str) and 0 < len(item[k]) <= 16000 for k in ("call_id", "name"))
                or not isinstance(item["arguments"], str) or len(item["arguments"]) > 16000
                or item["call_id"] in calls):
                raise ValueError("invalid historical call")
            calls[item["call_id"]] = item
        elif kind == "function_call_output":
            if (set(item) != {"type", "call_id", "output"} or not isinstance(item["call_id"], str)
                or item["call_id"] not in calls or item["call_id"] in outputs
                or not isinstance(item["output"], str) or len(item["output"]) > 16000
                or completed_calls.get(item["call_id"]) != digest([calls[item["call_id"]], item])):
                raise ValueError("historical result not verified")
            outputs.add(item["call_id"])
        else:
            raise ValueError("unsupported history item")
        result.append(dict(item))
    if set(calls) != outputs:
        raise ValueError("unpaired historical call")
    return result


def ingest(db, raw, headers, *, verify, binding, now):
    """Record one candidate signal in the existing append-only checkpoint store.

    SDK signature verification is injected by the host; no unverified JSON
    may reach this function's event path. The binding identifies exactly one
    currently authorized outstanding call and its immutable context digest.
    A signal is neither a tool result nor permission to dispatch.
    """
    if not isinstance(raw, bytes) or len(raw) > 65536 or verify(raw, headers) is not True:
        raise ValueError("signature not verified")
    event = json.loads(raw)
    if (event.get("type") != EVENT or event.get("object") != "event"
            or not isinstance(event.get("id"), str) or not event["id"]
            or type(event.get("created_at")) is not int or event["created_at"] > now
            or event["created_at"] < binding["issued_at"]
            or binding.get("scope") != "test" or binding.get("exact_readback") is not True
            or binding.get("active") is not True or binding.get("revoked") is not False
            or binding.get("paused") is not False or not binding["issued_at"] <= now < binding["expires_at"]):
        raise ValueError("event or authority not current")
    data = event["data"]
    action = data["requested_action"]
    if (action.get("type") != "function_call"
            or [data.get("id"), action.get("turn_id"), action.get("call_id")] !=
               [binding[k] for k in ("session_id", "turn_id", "call_id")]
            or not all(isinstance(binding.get(k), str) and binding[k] for k in
                       ("task", "revision", "grant", "session_id", "turn_id", "call_id", "history_digest"))):
        raise ValueError("unknown or foreign action")
    key = "agent-async:" + digest([binding[k] for k in ("task", "revision", "session_id", "turn_id", "call_id")])
    candidate = {k: binding[k] for k in ("task", "revision", "grant", "session_id", "turn_id", "call_id", "history_digest")}
    candidate.update(state="candidate-signal", evidence_scope="synthetic-contract-only")
    receipt = dict(candidate, first_event_id=event["id"], first_created_at=event["created_at"])
    # Same logical action under duplicate delivery IDs is the same candidate.
    # No event payload or signature is stored; immutable grant/context changes
    # produce a stale-checkpoint error, never a second candidate.
    try:
        token = save(db, key, receipt)
    except ValueError:
        # A different event ID may describe the same logical action. Inspect
        # the already committed record; do not overwrite or append an action.
        row = db.execute("SELECT token FROM persistence_journal WHERE name=? ORDER BY seq DESC LIMIT 1",
                         (key,)).fetchone()
        if row is None:
            raise
        token = row[0]
    recorded = restore(db, key, token)
    if ({k: v for k, v in recorded.items() if k not in ("first_event_id", "first_created_at")} != candidate
            or not recorded.get("first_event_id") or type(recorded.get("first_created_at")) is not int):
        raise ValueError("candidate readback mismatch")
    return key, token
