"""Read-only Drive probe. A restarted worker must present its prior state ID."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
import re
from pathlib import Path
import sqlite3
from uuid import uuid4

from drive import Drive, FILE_ID, FOLDER_MIME, PublicationError
from google_renewal import RenewalError, renew
from state_archive import _private_directory, _regular_private_file, StateArchiveError

POLICY = "DFG_TEST_PUBLISHER_POLICY"
LIMITS = {"version":1,"mode":"preflight_only","max_new_spend_usd":0,"max_files":3,"max_bundle_bytes":262144,"max_checks_per_utc_day":4,"expires_utc":"2026-12-12T20:00:00Z"}


def block_preflight_publish():
    # The presence of even a malformed preflight policy must block both CLIs.
    if POLICY in os.environ:
        raise PublicationError("Test policy allows preflight only")


def check(root, folder, previous, token, now, *, renewable=False, request_id=None):
    if request_id is not None and (not renewable or not re.fullmatch(
            r"dfg-[a-z0-9-]{8,64}", request_id)):
        raise PublicationError("Invalid authorization operation")
    try:
        policy = json.loads(os.environ.get(POLICY, ""))
    except ValueError:
        raise PublicationError("Missing or invalid Test policy") from None
    if (json.dumps(policy, sort_keys=True) != json.dumps(LIMITS, sort_keys=True)
            or now >= datetime.fromisoformat(LIMITS["expires_utc"])):
        raise PublicationError("Changed or expired Test policy")
    if not FILE_ID.fullmatch(folder or ""):
        raise PublicationError("Missing Test folder")
    _private_directory(root)
    db = root / "preflight.sqlite3"
    if previous is not None and not db.exists():
        raise PublicationError("Missing prior publisher state")
    if db.is_symlink() or db.exists():
        _regular_private_file(db)
    if renewable and token is not None:
        raise PublicationError("Ambiguous Google credential sources")
    drive = None if renewable else Drive(token)
    lifetime = None
    if not db.exists():
        os.close(os.open(db, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
    day = now.astimezone(timezone.utc).date().isoformat()
    binding = sha256(folder.encode()).hexdigest()
    with closing(sqlite3.connect(db, timeout=2)) as conn:
        conn.execute("PRAGMA synchronous=FULL")
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("CREATE TABLE IF NOT EXISTS binding(id TEXT PRIMARY KEY, folder_hash TEXT)")
        conn.execute("CREATE TABLE IF NOT EXISTS probe(id TEXT PRIMARY KEY, day TEXT, status TEXT)")
        row = conn.execute("SELECT * FROM binding").fetchone()
        if row is None:
            if previous is not None:
                raise PublicationError("Missing prior binding")
            state_id = str(uuid4())
            conn.execute("INSERT INTO binding VALUES (?,?)", (state_id, binding))
        elif row != (previous, binding):
            raise PublicationError("Reconcile prior state ID and folder before retry")
        else:
            state_id = previous
        conn.execute("""CREATE TABLE IF NOT EXISTS authorization(
            request_id TEXT PRIMARY KEY, probe_id TEXT UNIQUE NOT NULL,
            started INTEGER NOT NULL, lifetime INTEGER)""")
        if request_id is not None:
            saved = conn.execute("""SELECT p.id,p.status,a.started,a.lifetime
                FROM authorization a JOIN probe p ON p.id=a.probe_id
                WHERE a.request_id=?""", (request_id,)).fetchone()
            if saved:
                if saved[1] != "verified":
                    raise PublicationError("Reconcile previous authorization attempt")
                return {"state_id": state_id, "probe_id": saved[0],
                        "status": "historical_receipt", "publication_allowed": False,
                        "started": saved[2], "renewed_lifetime_seconds": saved[3]}
        if renewable and conn.execute("""SELECT 1 FROM authorization a
                JOIN probe p ON p.id=a.probe_id WHERE p.status!='verified'""").fetchone():
            raise PublicationError("Reconcile unresolved authorization before renewal")
        count = conn.execute("SELECT count(*) FROM probe WHERE day=?", (day,)).fetchone()[0]
        if count >= policy["max_checks_per_utc_day"]:
            raise PublicationError("Daily check cap reached")
        operation = str(uuid4())
        conn.execute("INSERT INTO probe VALUES (?,?,?)", (operation, day, "pending"))
        if request_id is not None:
            conn.execute("INSERT INTO authorization VALUES (?,?,?,NULL)",
                         (request_id, operation, int(now.timestamp())))
        conn.commit()
        print(json.dumps({"state_id": state_id, "probe_id": operation,
                          "attempt_today": count + 1}), flush=True)
        try:
            if renewable:
                access, lifetime = renew()
                drive = Drive(access)
            meta = drive.metadata(folder)
            if not (meta and meta.get("id") == folder and meta.get("mimeType") == FOLDER_MIME
                    and meta.get("shared") is False and meta.get("trashed") is False
                    and meta.get("ownedByMe") is True
                    and meta.get("capabilities", {}).get("canAddChildren") is True):
                raise PublicationError("Test destination failed owner and privacy checks")
        except RenewalError:
            conn.execute("UPDATE probe SET status='renewal_blocked' WHERE id=?", (operation,))
            conn.commit()
            raise
        except Exception:
            conn.execute("UPDATE probe SET status='blocked' WHERE id=?", (operation,))
            conn.commit()
            raise PublicationError("Drive probe blocked. Reconcile the recorded attempt.") from None
        if request_id is not None:
            conn.execute("UPDATE authorization SET lifetime=? WHERE probe_id=?", (lifetime, operation))
        conn.execute("UPDATE probe SET status='verified' WHERE id=?", (operation,))
        conn.commit()
        return {"state_id": state_id, "probe_id": operation, "reopened": row is not None,
                "renewed_lifetime_seconds": lifetime,
                "status": "folder_verified", "publication_allowed": False,
                "expected_incremental_usd": 0, "actual_usd": None}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--resume", help="previously recorded state ID")
    parser.add_argument("--renew-google", action="store_true",
                        help="Use the isolated worker's sealed offline grant once")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        root = os.environ.get("DFG_STATE_DIR")
        if not root or not Path(root).is_absolute():
            raise PublicationError("Private absolute DFG_STATE_DIR required")
        print(json.dumps(check(Path(root), os.environ.get("DOCUFORGE_TEST_FOLDER_ID"),
                               args.resume, os.environ.pop("DOCUFORGE_DRIVE_ACCESS_TOKEN", None),
                               datetime.now(timezone.utc), renewable=args.renew_google)))
    except (PublicationError, StateArchiveError, OSError, sqlite3.Error) as error:
        parser.exit(1, f"Blocked: {error if isinstance(error, PublicationError) else type(error).__name__}\n")
