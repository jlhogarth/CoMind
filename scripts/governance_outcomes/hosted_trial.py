"""Two isolated hosted workers; the only provider operation is a public CI read."""
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

from runtime import database, delegate, github, status, steer, tick

PR = 644


def run(phase, directory):
    db = database(directory)
    if phase == "claim":
        if db.execute("SELECT count(*) FROM assignments").fetchone()[0]:
            raise RuntimeError("Require a fresh isolated trial journal")
        head = github(f"/pulls/{PR}")["head"]["sha"]
        delegate(db, PR, head)
        child = subprocess.run([sys.executable, __file__, "interrupt", directory], check=False)
        if child.returncode != 75 or status(db, PR)["state"] != "reading":
            raise RuntimeError("Expected process death after durable claim")
    elif phase == "interrupt":
        tick(db, lambda *_: os._exit(75))
        raise RuntimeError("No assignment claimed")
    else:
        row = status(db, PR)
        if row["state"] != "reading" or row["attempts"] != 1:
            raise RuntimeError("Interrupted assignment missing")
        row = steer(db, PR, row["revision"], row["sha"], 9, True, "Hold for successor readback")
        if tick(db) is not None:
            raise RuntimeError("Paused work was dispatched")
        steer(db, PR, row["revision"], row["sha"], 9, False, "Resume exact-head CI only")
        result = tick(db)
        if result["state"] != "verified" or tick(db) is not None:
            raise RuntimeError(f"CI readback did not verify: {result}")
        print(json.dumps(result))
    db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=("claim", "interrupt", "recover"))
    parser.add_argument("directory")
    args = parser.parse_args()
    run(args.phase, str(Path(args.directory)))
