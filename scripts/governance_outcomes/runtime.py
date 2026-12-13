"""Owner-local CoMind Test assignments. Only provider operation: read exact-head CI."""
import hashlib
import json
import os
import re
import sqlite3
import stat
import time
import urllib.request
from contextlib import contextmanager
from http.client import HTTPException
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
CREATE TABLE IF NOT EXISTS chain_members (
  pr INTEGER PRIMARY KEY REFERENCES assignments(pr), chain_key TEXT NOT NULL,
  position INTEGER NOT NULL, UNIQUE(chain_key, position)
);
CREATE TABLE IF NOT EXISTS handoffs (
  successor INTEGER NOT NULL, revision INTEGER NOT NULL, predecessor INTEGER NOT NULL,
  source_revision INTEGER NOT NULL, digest TEXT NOT NULL, accepted_at INTEGER,
  PRIMARY KEY(successor, revision)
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
    member = db.execute("SELECT chain_key,position FROM chain_members WHERE pr=?", (pr,)).fetchone()
    if member:
        result["chain"] = dict(member)
        link = db.execute("SELECT * FROM handoffs WHERE successor=? AND revision=?",
                          (pr, row["revision"])).fetchone()
        result["handoff"] = dict(link) if link else None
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


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def delegate_chain(db, prs, shas, priority):
    """Explicitly enroll a bounded stack. Never repurpose an existing standalone assignment."""
    if (not isinstance(prs, list) or not isinstance(shas, list)
            or not 2 <= len(prs) <= 3 or len(prs) != len(shas)):
        raise ValueError("Expected two or three PRs and their corresponding heads")
    integer(priority, 0, 9)
    for pr, sha in zip(prs, shas):
        integer(pr, 1, 2147483647)
        commit_sha(sha)
    if len(set(prs)) != len(prs) or len(set(shas)) != len(shas):
        raise ValueError("Duplicate PR or revision")
    key = digest([REPO, prs, shas, priority])
    with write(db):
        previous = db.execute("SELECT pr FROM chain_members WHERE chain_key=? ORDER BY position",
                              (key,)).fetchall()
        if previous:
            rows = [status(db, r["pr"]) for r in previous]
            if [(r["pr"], r["sha"], r["priority"]) for r in rows] != list(zip(prs, shas, [priority]*len(prs))):
                raise ValueError("Chain changed; read status before steering")
            return rows
        for i, (pr, sha) in enumerate(zip(prs, shas)):
            if db.execute("SELECT 1 FROM assignments WHERE pr=?", (pr,)).fetchone():
                raise ValueError("Assignment already reserved")
            db.execute("INSERT INTO assignments(pr,sha,priority,state) VALUES(?,?,?,?)",
                       (pr, sha, priority, "held" if i else "ready"))
            db.execute("INSERT INTO chain_members VALUES(?,?,?)", (pr, key, i))
            audit(db, pr, "chain-enrolled", key)
        return [status(db, pr) for pr in prs]


def relatives(db, row, direction):
    if "chain" not in row:
        return []
    chain = row["chain"]
    members = db.execute("SELECT pr,position FROM chain_members WHERE chain_key=? ORDER BY position",
                         (chain["chain_key"],)).fetchall()
    return [status(db, m["pr"]) for m in members if (m["position"] - chain["position"])*direction > 0]


def receipt_digest(row):
    return digest([row["assignment_id"], row["revision"], row["sha"], row["receipt"]])


def offer(db, source, target):
    if source["state"] != "verified" or target["state"] != "held":
        return
    db.execute("""INSERT INTO handoffs(successor,revision,predecessor,source_revision,digest)
                  VALUES(?,?,?,?,?)""", (target["pr"], target["revision"], source["pr"],
                                         source["revision"], receipt_digest(source)))
    db.execute("UPDATE assignments SET state='ready' WHERE pr=?", (target["pr"],))
    audit(db, target["pr"], "handoff-offered", receipt_digest(source))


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
        # A correction invalidates the entire downstream proof, including in-flight claims.
        for child in relatives(db, row, 1):
            db.execute("""UPDATE assignments SET state=CASE WHEN state='paused' THEN 'paused' ELSE 'held' END,
                          revision=revision+1, attempts=0,due=0,receipt=NULL WHERE pr=?""", (child["pr"],))
            audit(db, child["pr"], "upstream-steered", str(pr))
        parents = relatives(db, row, -1)
        if parents and not paused:
            db.execute("UPDATE assignments SET state='held' WHERE pr=?", (pr,))
            offer(db, parents[-1], status(db, pr))
        audit(db, pr, "steered", json.dumps([sha, priority, paused, note]))
        return status(db, pr)


def github(path):
    req = urllib.request.Request(API + path, headers={"User-Agent": "CoMind-Test-Outcome-Reader",
                                                      "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=8) as response:
        return json.load(response)


def inspect_ci(pr, sha, fetch=github):
    bases = []
    def check_head():
        p = fetch(f"/pulls/{pr}")
        base = p.get("base", {})
        bases.append((base.get("repo") or {}).get("full_name") == REPO and base.get("sha"))
        return (p["state"] == "open" and p["head"]["repo"]["full_name"] == REPO
                and p["head"]["sha"] == sha)
    if not check_head():
        return "blocked", {"reason": "PR closed or head changed"}
    result = fetch(f"/actions/runs?event=pull_request&head_sha={sha}&per_page=100")
    if result["total_count"] > 100 or result["total_count"] != len(result["workflow_runs"]):
        return "blocked", {"reason": "Incomplete or oversized run set"}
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
    if bases[0] != bases[1]:
        return "blocked", {"reason": "Base changed during verification"}
    if bases[0]:
        receipt["base_sha"] = bases[0]
        if any(not any(link["number"] == pr and link.get("base", {}).get("sha") == bases[0]
                       for link in r["pull_requests"]) for r in latest.values()):
            return "blocked", {"reason": "PR run base evidence missing or changed"}
    if not any(r["name"] == "CI" for r in evidence) or any(r["status"] != "completed" for r in evidence):
        return "waiting", receipt
    if any(r["conclusion"] != "success" for r in evidence):
        return "blocked", receipt
    return "verified", receipt


def inspect_chain(db, parents, target, inspect):
    """The receiving worker independently re-reads every source before its own read."""
    for parent, child in zip(parents, parents[1:] + [target]):
        link = child["handoff"]
        if (not link or parent["state"] != "verified" or link["predecessor"] != parent["pr"]
                or link["source_revision"] != parent["revision"] or link["digest"] != receipt_digest(parent)
                or (child is not target and link["accepted_at"] is None)):
            return "blocked", {"reason": "Unreconciled predecessor receipt"}
        state, fresh = inspect(parent["pr"], parent["sha"])
        if state != "verified" or fresh != parent["receipt"]:
            return "blocked", {"reason": "Predecessor evidence changed", "pr": parent["pr"]}
    current = status(db, target["pr"])
    if (current["revision"], current["attempts"], current["state"]) != (
            target["revision"], target["attempts"], "reading"):
        return "blocked", {"reason": "Claim superseded before target inspection"}
    state, evidence = inspect(target["pr"], target["sha"])
    if state == "verified":
        runs = evidence.get("runs") or []
        if (not SHA.fullmatch(evidence.get("base_sha") or "")
                or evidence.get("repository") != REPO or evidence.get("pr") != target["pr"]
                or evidence.get("sha") != target["sha"] or not any(r["name"] == "CI" for r in runs)
                or any(r["status"] != "completed" or r["conclusion"] != "success" for r in runs)
                or (parents and evidence.get("base_sha") != parents[-1]["sha"])):
            return "blocked", {"reason": "Invalid receipt or stack base mismatch"}
    return state, evidence


def event_count(db, job):
    return db.execute("SELECT count(*) FROM seen_events WHERE pr=? AND revision=?",
                      (job["pr"], job["revision"])).fetchone()[0]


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
        target = status(db, job["pr"])
        parents = relatives(db, target, -1)
        events_at_claim = event_count(db, job)
    try:
        if "chain" in target:
            state, receipt = inspect_chain(db, parents, target, inspect)
        else:
            state, receipt = inspect(job["pr"], job["sha"])
    except (OSError, HTTPException, ValueError, KeyError, TypeError) as error:
        state, receipt = "waiting", {"reason": type(error).__name__, "detail": str(error)[:300]}
    if state == "waiting" and attempt >= 8:
        state = "blocked"
        receipt["reason"] = "Read budget exhausted; inspect evidence and resume"
    with write(db):
        # Coalesce new completion hints without shortening an active read lease.
        due = now + min(900, 15 * 2**min(6, attempt))
        if state == "waiting" and event_count(db, job) > events_at_claim:
            due = 0
        row = db.execute("""UPDATE assignments SET state=?,due=?,receipt=?
                WHERE pr=? AND revision=? AND attempts=? AND state='reading'""",
                (state, due, json.dumps(receipt),
                 job["pr"], job["revision"], attempt))
        if row.rowcount:
            audit(db, job["pr"], state, json.dumps(receipt))
            if state == "verified" and "chain" in target:
                if parents:
                    db.execute("UPDATE handoffs SET accepted_at=unixepoch() WHERE successor=? AND revision=?",
                               (job["pr"], job["revision"]))
                    audit(db, job["pr"], "handoff-accepted", target["handoff"]["digest"])
                successors = relatives(db, target, 1)
                if successors:
                    offer(db, status(db, job["pr"]), successors[0])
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
    # One stack inspection has up to nine bounded HTTP requests and a 120s claim. No paid work is eligible.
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
