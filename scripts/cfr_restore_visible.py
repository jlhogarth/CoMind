"""Recover a CFR visible-discussion snapshot into a NEW private SQLite file only."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import uuid


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def restore(source, expected, target):
    raw = source.read_bytes()
    require(digest(raw) == expected, "File hash mismatch")
    doc = json.loads(raw)
    require(doc["format"] == "CoMind-CFR-visible-v1" and doc["complete"] is False,
            "Unknown format or completeness claim")
    rows = doc["items"]
    require(isinstance(rows, list) and rows, "Empty recovery")
    positions, origins = {}, {}
    for row in rows:
        batch = row["batch"]
        require(batch == 'cfr:visible:' + str(uuid.UUID(batch.removeprefix('cfr:visible:'))),
                "Bad local batch identifier")
        origin = row["provenance"]
        require(origin["origin"] == "operator_relay" and origin["complete"] is False
                and origin["native_export"] is False, "Invalid origin")
        require(origins.setdefault(batch, origin) == origin, "Provenance changed")
        positions[batch] = positions.get(batch, 0) + 1
        require(row["position"] == positions[batch], "Duplicate, gap or disorder")
        require(row["role"] in ('user', 'assistant'), "Invalid speaker")
        require(digest(row["body"].encode()) == row["sha256"], "Body changed")
    for batch, count in positions.items():
        origin = origins[batch]
        require(count == origin["expected_count"], "Missing tail")
        if "previous_batch" in origin:
            require("cfr:visible:" + origin["previous_batch"] in origins, "Missing earlier batch")
    # Exclusive creation avoids overwriting a prior recovery or following a symlink.
    os.close(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600))
    db = sqlite3.connect(target)
    try:
        with db:
            db.execute("CREATE TABLE visible(ordinal INTEGER PRIMARY KEY, batch TEXT, "
                       "position INTEGER, role TEXT, body TEXT, original_json TEXT, "
                       "UNIQUE(batch,position))")
            for i, r in enumerate(rows, 1):
                db.execute("INSERT INTO visible VALUES(?,?,?,?,?,?)",
                           (i, r["batch"], r["position"], r["role"], r["body"],
                            json.dumps(r, ensure_ascii=False)))
    finally:
        db.close()
    db = sqlite3.connect(target.resolve().as_uri() + "?mode=ro", uri=True)
    try:
        require(db.execute("PRAGMA integrity_check").fetchone() == ("ok",), "Bad SQLite file")
        restored = db.execute("SELECT role,body,original_json FROM visible ORDER BY ordinal").fetchall()
        require(len(restored) == len(rows) and all(
            (role, body, json.loads(payload)) == (r["role"], r["body"], r)
            for (role, body, payload), r in zip(restored, rows)), "Readback failed")
    finally:
        db.close()
    print(f"PASS | {len(positions)} partial batches | {len(rows)} items | exact offline readback")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("sha256", help="Independent receipt digest")
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    restore(args.snapshot, args.sha256, args.destination)
