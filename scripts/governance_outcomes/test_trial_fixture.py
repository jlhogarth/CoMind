"""Explicit synthetic vs live hosted trial acceptance boundary."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import hosted_trial as trial
from runtime import database


class TrialFixtureTests(unittest.TestCase):
    def test_distinct_processes_and_replay_denied(self):
        with tempfile.TemporaryDirectory() as directory:
            for phase in ("claim", "recover", "consume", "consume", "audit"):
                result = subprocess.run([sys.executable, trial.__file__, phase, directory, "--fixture"],
                                        capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
            receipt = json.loads(result.stdout)
            self.assertEqual(receipt["evidence_scope"], "synthetic-contract-only")
            self.assertEqual(receipt["pending"], 0)
            self.assertEqual(len(receipt["receipts"]), 3)
            for row in receipt["receipts"]:
                self.assertEqual(row["receipt"]["evidence_scope"], "synthetic-contract-only")
                self.assertIn(row["pr"], trial.FIXTURE_PRS)
            for args in (["consume", "--fixture"], ["recover"], ["audit"], ["claim", "--fixture"]):
                rejected = subprocess.run([sys.executable, trial.__file__, args[0], directory, *args[1:]],
                                          capture_output=True, text=True)
                self.assertNotEqual(rejected.returncode, 0)
            with database(directory) as db:
                self.assertEqual(db.execute("SELECT count(*) FROM handoffs").fetchone()[0], 2)

    def test_closed_live_chain_refuses_before_enrollment(self):
        for failure in ("closed", "wrong-base"):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as directory:
                def response(path):
                    pr = int(path.rsplit("/", 1)[1])
                    i = trial.PRS.index(pr)
                    return {"state": "closed" if i == 0 and failure == "closed" else "open",
                            "head": {"repo": {"full_name": trial.REPO}, "sha": str(i+1)*40},
                            "base": {"repo": {"full_name": trial.REPO},
                                     "sha": "x"*40 if i == 1 and failure == "wrong-base" else str(i)*40}}
                with patch.object(trial, "trial_read", side_effect=response), \
                        patch.object(trial.subprocess, "run") as spawn:
                    with self.assertRaisesRegex(RuntimeError, "fresh owner enrollment"):
                        trial.run("claim", directory)
                    spawn.assert_not_called()
                with database(directory) as db:
                    self.assertEqual(db.execute("SELECT count(*) FROM assignments").fetchone()[0], 0)

    def test_live_targets_not_available_in_fixture_reader(self):
        for pr in trial.PRS:
            with self.assertRaises(ValueError):
                trial.fixture_read(f"/pulls/{pr}")
