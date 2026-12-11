"""One-shot authorization checks for trusted Test runners. No token vending."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3

from drive import FILE_ID, PublicationError
from google_renewal import KEYS
from publisher_preflight import check, LIMITS, POLICY
from state_archive import _private_directory, _regular_private_file, StateArchiveError

LANE = "DFG-003"


def health(root, folder, state, now):
    """Read-only local assessment. Never contacts Google or creates state."""
    db = root / "preflight.sqlite3"
    if not db.exists():
        if state or db.is_symlink():
            raise PublicationError("Missing prior state")
        return "uninitialized"
    _regular_private_file(db)
    with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as conn:
        binding = conn.execute("SELECT id,folder_hash FROM binding").fetchall()
        if binding != [(state, sha256(folder.encode()).hexdigest())]:
            raise PublicationError("State or destination mismatch")
        if not conn.execute("""SELECT 1 FROM sqlite_master
                WHERE type='table' AND name='authorization'""").fetchone():
            return "no_renewal_evidence"
        rows = conn.execute("""SELECT p.status,a.started,a.lifetime FROM authorization a
            LEFT JOIN probe p ON p.id=a.probe_id ORDER BY a.rowid DESC""").fetchall()
        if not rows:
            return "no_renewal_evidence"
        if any(row[0] != "verified" for row in rows):
            return "reconciliation_required"
        _, started, lifetime = rows[0]
        elapsed = int(now.timestamp()) - started
        if elapsed < 0 or not isinstance(lifetime, int) or not 120 <= lifetime <= 3600:
            return "reconciliation_required"
        return "renewal_due" if elapsed >= lifetime else "recent_probe_only"


def dispatch(lane, environment, action, state=None, operation=None):
    if (lane, environment) != (LANE, "Test") or action not in ("health", "probe"):
        raise PublicationError("No approved authorization binding")
    now = datetime.now(timezone.utc)
    if now >= datetime.fromisoformat(LIMITS["expires_utc"]):
        raise PublicationError("Test policy expired")
    try:
        policy = json.loads(os.environ.get(POLICY, ""))
    except ValueError:
        raise PublicationError("Invalid policy") from None
    if json.dumps(policy, sort_keys=True) != json.dumps(LIMITS, sort_keys=True):
        raise PublicationError("Unapproved policy")
    root = Path(os.environ.get("DFG_STATE_DIR", ""))
    folder = os.environ.get("DOCUFORGE_TEST_FOLDER_ID", "")
    if not root.is_absolute() or not FILE_ID.fullmatch(folder):
        raise PublicationError("Missing private state or destination")
    _private_directory(root)
    if action == "health":
        return {"status": health(root, folder, state, now),
                "configured": all(bool(os.environ.get(k)) for k in KEYS),
                "publication_allowed": False, "provider_contacted": False}
    if not operation or not all(os.environ.get(k) for k in KEYS):
        raise PublicationError("Operation and sealed grant required")
    return check(root, folder, state, os.environ.get("DOCUFORGE_DRIVE_ACCESS_TOKEN"),
                 now, renewable=True, request_id=operation)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["probe", "health"])
    parser.add_argument("--lane", required=True)
    parser.add_argument("--environment", required=True)
    parser.add_argument("--resume")
    parser.add_argument("--operation")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        result = dispatch(args.lane, args.environment, args.action, args.resume, args.operation)
        print(json.dumps(result))
        if args.action == "health" and (not result["configured"] or
                                        result["status"] != "recent_probe_only"):
            raise SystemExit(2)
    except PublicationError as error:
        parser.exit(1, f"Blocked: {error}\n")
    except (StateArchiveError, sqlite3.Error, OSError):
        parser.exit(1, "Blocked: private state unavailable\n")
