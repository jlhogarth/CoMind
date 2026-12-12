"""Owner-local CoMind Test assignments. Only provider operation: read exact-head CI."""
import json
import os
import re
import sqlite3
import stat
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

REPO = "jlhogarth/CoMind"
API = "https://api.github.com/repos/" + REPO
SHA = re.compile(r"[0-9a-f]{40}")
SCHEMA = """
CREATE TABLE IF NOT EXISTS assignments (
  pr INTEGER PRIMARY KEY, sha TEXT NOT NULL, priority INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT 'ready',
  note TEXT NOT NULL DEFAULT '', attempts INTEGER NOT NULL DEFAULT 0,
  due INTEGER NOT NULL DEFAULT 0, receipt TEXT
);
CREATE TABLE IF NOT EXISTS credit_windows (
  source TEXT NOT NULL, deadline INTEGER NOT NULL, selected TEXT NOT NULL, PRIMARY KEY(source, deadline)
);
CREATE TABLE IF NOT EXISTS seen_events (pr INTEGER, revision INTEGER, event_key TEXT, PRIMARY KEY(pr, revision, event_key));
CREATE TABLE IF NOT EXISTS history (
  sequence INTEGER PRIMARY KEY, pr INTEGER NOT NULL, revision INTEGER NOT NULL,
  happened INTEGER NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL
);
"""


def database(directory):
    directory = Path(directory)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    mode = directory.lstat()
    if not stat.S_ISDIR(mode.st_mode) or mode.st_uid != os.getuid() or mode.st_mode & 0o077:
        raise ValueError("Require a private directory owned by the current Test operator")
    db = sqlite3.connect(directory / "outcomes.db", timeout=10, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    return db


@contextmanager
def write(db):
    db.execute("BEGIN IMMEDIATE")
    try:
        yield
        db.commit()
    except BaseException:
        db.rollback()
        raise


def integer(value, low, high):
    if type(value) is not int or not low <= value <= high:
        raise ValueError("Integer outside the permitted range")
    return value


def commit_sha(value):
    if not isinstance(value, str) or not SHA.fullmatch(value):
        raise ValueError("Expected a full lowercase Git commit SHA")
    return value


def status(db, pr):
    row = db.execute("SELECT * FROM assignments WHERE pr=?", (pr,)).fetchone()
    if row is None:
        raise ValueError("Assignment not enrolled")
    result = dict(row)
    result["assignment_id"] = f"{REPO}/pull/{pr}/exact-ci"
    if result["receipt"]:
        result["receipt"] = json.loads(result["receipt"])
    return result


def audit(db, pr, event, detail):
    db.execute("""INSERT INTO history(pr,revision,happened,event,detail)
                  SELECT pr,revision,unixepoch(),?,? FROM assignments WHERE pr=?""",
               (event, detail, pr))


def delegate(db, pr, sha, priority=5):
    integer(pr, 1, 2147483647)
    commit_sha(sha)
    integer(priority, 0, 9)
    with write(db):
        row = db.execute("SELECT sha FROM assignments WHERE pr=?", (pr,)).fetchone()
        if row and row["sha"] != sha:
            raise ValueError("Already enrolled at another revision; use steer")
        if not row:
            db.execute("INSERT INTO assignments(pr,sha,priority) VALUES(?,?,?)", (pr, sha, priority))
            audit(db, pr, "delegated", sha)
        return status(db, pr)


def steer(db, pr, revision, sha, priority, paused, note):
    commit_sha(sha)
    integer(priority, 0, 9)
    if type(paused) is not bool or not isinstance(note, str) or not 1 <= len(note.strip()) <= 1000:
        raise ValueError("Expected pause setting and a bounded correction")
    with write(db):
        row = status(db, pr)
        if integer(revision, 1, 2147483647) != row["revision"]:
            raise ValueError("Stale correction; reread assignment")
        db.execute("""UPDATE assignments SET sha=?,priority=?,state=?,note=?,revision=revision+1,
                   due=0,attempts=0,receipt=NULL WHERE pr=?""",
                   (sha, priority, "paused" if paused else "ready", note, pr))
        audit(db, pr, "steered", json.dumps([sha, priority, paused, note]))
        return status(db, pr)


def github(path):
    req = urllib.request.Request(API + path, headers={"User-Agent": "CoMind-Test-Outcome-Reader",
                                                      "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=15) as response:
        return json.load(response)


def inspect_ci(pr, sha, fetch=github):
    def check_head():
        p = fetch(f"/pulls/{pr}")
        return (p["state"] == "open" and p["head"]["repo"]["full_name"] == REPO
                and p["head"]["sha"] == sha)
    if not check_head():
        return "blocked", {"reason": "PR closed or head changed"}
    result = fetch(f"/actions/runs?event=pull_request&head_sha={sha}&per_page=100")
    if result["total_count"] > 100:
        return "blocked", {"reason": "Run set exceeds bounded inspection"}
    latest = {}
    for run in result["workflow_runs"]:
        if (run["head_sha"] == sha and run["event"] == "pull_request"
                and any(p["number"] == pr for p in run["pull_requests"])):
            key = run["workflow_id"]
            if key not in latest or run["id"] > latest[key]["id"]:
                latest[key] = run
    evidence = [{"run": r["html_url"], "attempt": r["run_attempt"], "name": r["name"],
                 "status": r["status"], "conclusion": r["conclusion"]}
                for r in sorted(latest.values(), key=lambda r: r["id"])]
    receipt = {"repository": REPO, "pr": pr, "sha": sha, "runs": evidence}
    if not check_head():
        return "blocked", {"reason": "Head changed during verification"}
    if not any(r["name"] == "CI" for r in evidence) or any(r["status"] != "completed" for r in evidence):
        return "waiting", receipt
    if any(r["conclusion"] != "success" for r in evidence):
        return "blocked", receipt
    return "verified", receipt


def tick(db, inspect=inspect_ci, now=None):
    now = int(time.time()) if now is None else now
    # Reading GitHub is repeatable. Lease only the read; never replay a provider write.
    with write(db):
        job = db.execute("""SELECT * FROM assignments WHERE state IN ('ready','waiting','reading')
                            AND due<=? ORDER BY priority DESC,due,pr LIMIT 1""", (now,)).fetchone()
        if not job:
            return None
        if job["attempts"] >= 8:
            db.execute("UPDATE assignments SET state='blocked' WHERE pr=?", (job["pr"],))
            audit(db, job["pr"], "blocked", "Read budget exhausted during interruption")
            return status(db, job["pr"])
        attempt = job["attempts"] + 1
        db.execute("UPDATE assignments SET state='reading',due=?,attempts=? WHERE pr=?",
                   (now + 120, attempt, job["pr"]))
        audit(db, job["pr"], "read-start", str(attempt))
    try:
        state, receipt = inspect(job["pr"], job["sha"])
    except (OSError, ValueError, KeyError, TypeError) as error:
        state, receipt = "waiting", {"reason": type(error).__name__, "detail": str(error)[:300]}
    if state == "waiting" and attempt >= 8:
        state = "blocked"
        receipt["reason"] = "Read budget exhausted; inspect evidence and resume"
    with write(db):
        row = db.execute("""UPDATE assignments SET state=?,due=?,receipt=?
                WHERE pr=? AND revision=? AND attempts=? AND state='reading'""",
                (state, now + min(900, 15 * 2**min(6, attempt)), json.dumps(receipt),
                 job["pr"], job["revision"], attempt))
        if row.rowcount:
            audit(db, job["pr"], state, json.dumps(receipt))
        return status(db, job["pr"])


def wake(db, pr, sha, event_key=None):
    """Treat source events as hints. Re-read the provider before recording success."""
    commit_sha(sha)
    with write(db):
        row = status(db, pr)
        if row["sha"] != sha:
            raise ValueError("Event belongs to another head")
        if event_key is not None:
            inserted = db.execute("INSERT OR IGNORE INTO seen_events VALUES(?,?,?)",
                                  (pr, row["revision"], event_key))
            if not inserted.rowcount:
                return row
        if row["state"] == "waiting":
            db.execute("UPDATE assignments SET due=0 WHERE pr=?", (pr,))
        return status(db, pr)


def ready(db, remaining_seconds):
    # One read has three bounded HTTP requests and a 120s claim. No paid work is eligible.
    integer(remaining_seconds, 0, 604800)
    if remaining_seconds < 120:
        return []
    rows = db.execute("""SELECT pr FROM assignments WHERE state IN ('ready','waiting','reading')
                         AND due<=unixepoch() ORDER BY priority DESC,due,pr""")
    return [status(db, row["pr"]) for row in rows]

def apply_credit_window(db, source, deadline, max_jobs):
    """Accept an owner-verified opportunity and accelerate only enrolled, repeatable reads."""
    url = urlsplit(source)
    if url.scheme != "https" or not url.hostname or url.username or url.password:
        raise ValueError("Verified announcement or account evidence URL required")
    integer(max_jobs, 1, 20)
    integer(deadline, 1, 2147483647)
    now = int(time.time())
    with write(db):
        previous = db.execute("SELECT selected FROM credit_windows WHERE source=? AND deadline=?",
                              (source, deadline)).fetchone()
        if previous:
            return json.loads(previous["selected"])
        slots = min(max_jobs, (deadline - now) // 120)
        if slots < 1 or deadline - now > 604800:
            raise ValueError("Window must allow a bounded read within the coming week")
        rows = db.execute("""SELECT pr,revision FROM assignments WHERE state IN ('ready','waiting')
                             AND attempts<8 ORDER BY priority DESC,due,pr LIMIT ?""", (slots,)).fetchall()
        selected = [dict(r) for r in rows]
        for row in rows:
            db.execute("UPDATE assignments SET due=0 WHERE pr=?", (row["pr"],))
            audit(db, row["pr"], "credit-window-wake", source)
        db.execute("INSERT INTO credit_windows VALUES(?,?,?)", (source, deadline, json.dumps(selected)))
        return selected
