"""Bounded hosted trial. Workers only read public PR metadata and Actions runs."""
import argparse
import json
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

from runtime import API, REPO, database, delegate_chain, digest, github, inspect_ci, receipt_digest, status, steer, tick

# Explicit enrollment by the #646 Test owner. No targets derived from PR text or events.
PRS = [620, 628, 644]
ROOT = PRS[0]


class FixedGitHubReads(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def trial_read(path):
    if path not in {f"/pulls/{pr}" for pr in PRS} and not re.fullmatch(
            r"/actions/runs\?event=pull_request&head_sha=[a-f0-9]{40}&per_page=100", path):
        raise ValueError("Unexpected trial target")
    if os.getenv("GITHUB_ACTIONS") != "true":
        return github(path)
    token = os.getenv("TRIAL_READ_TOKEN")
    if not token or os.getenv("GITHUB_REPOSITORY") != REPO or os.getenv("GITHUB_REF") != "refs/pull/647/merge":
        raise ValueError("Missing scoped trial identity")
    req = urllib.request.Request(API + path, headers={"Accept": "application/vnd.github+json",
                                                     "User-Agent": "CoMind-Test-Outcome-Reader"})
    req.add_unredirected_header("Authorization", "Bearer " + token)
    with urllib.request.build_opener(FixedGitHubReads()).open(req, timeout=8) as response:
        return json.load(response)


def trial_inspect(pr, sha):
    return inspect_ci(pr, sha, fetch=trial_read)


def run(phase, directory):
    db = database(directory)
    if phase == "claim":
        if db.execute("SELECT count(*) FROM assignments").fetchone()[0]:
            raise RuntimeError("Require a fresh isolated trial journal")
        heads = [trial_read(f"/pulls/{pr}")["head"]["sha"] for pr in PRS]
        delegate_chain(db, PRS, heads, 5)
        child = subprocess.run([sys.executable, __file__, "interrupt", directory], check=False,
                               env={k: v for k, v in os.environ.items() if k != "TRIAL_READ_TOKEN"})
        if child.returncode != 75 or status(db, ROOT)["state"] != "reading":
            raise RuntimeError("Expected process death after durable claim")
        print("Interrupted after claim", ROOT, heads)
    elif phase == "interrupt":
        tick(db, lambda *_: os._exit(75))
        raise RuntimeError("No assignment claimed")
    elif phase == "recover":
        row = status(db, ROOT)
        if row["state"] != "reading" or row["attempts"] != 1:
            raise RuntimeError("Interrupted assignment missing")
        row = steer(db, ROOT, row["revision"], row["sha"], 5, True, "Hold for successor readback")
        if tick(db, trial_inspect) is not None:
            raise RuntimeError("Paused work was dispatched")
        steer(db, ROOT, row["revision"], row["sha"], 5, False, "Resume exact-head CI only")
        result = tick(db, trial_inspect)
        if result["state"] != "verified" or status(db, PRS[1])["state"] != "ready":
            raise RuntimeError(f"No verified predecessor: {result}")
        print(json.dumps(result))
    elif phase == "consume":
        # This process has no enrollment, steering or forced-wake step.
        result = tick(db, trial_inspect)
        if not result or result["state"] != "verified" or not result["handoff"]["accepted_at"]:
            raise RuntimeError(f"Missing consumer receipt: {result}")
        print("Accepted", result["pr"], result["sha"], len(result["receipt"]["runs"]), "runs")
    else:
        rows = [status(db, pr) for pr in PRS]
        if [r["state"] for r in rows] != ["verified"]*len(PRS) or tick(db, trial_inspect) is not None:
            raise RuntimeError("Incomplete chain or duplicate work")
        if db.execute("SELECT count(*) FROM handoffs").fetchone()[0] != len(PRS)-1:
            raise RuntimeError("Unexpected handoff count")
        for i, row in enumerate(rows):
            events = [r[0] for r in db.execute("SELECT event FROM history WHERE pr=? AND revision=?",
                                             (row["pr"], row["revision"]))]
            if any(events.count(event) != 1 for event in ["read-start", "verified"] +
                   (["handoff-offered", "handoff-accepted"] if i else [])):
                raise RuntimeError("Claim or receipt mismatch")
            if i:
                link = row["handoff"]
                if (not link["accepted_at"] or link["digest"] != receipt_digest(rows[i-1])
                        or row["receipt"]["base_sha"] != rows[i-1]["sha"]):
                    raise RuntimeError("Unbound handoff")
        print(json.dumps(dict(operation=rows[0]["chain"]["chain_key"], receipts=rows,
                              receipt_sha256=digest(rows), pending=0)))
    db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=("claim", "interrupt", "recover", "consume", "audit"))
    parser.add_argument("directory")
    args = parser.parse_args()
    run(args.phase, str(Path(args.directory)))
