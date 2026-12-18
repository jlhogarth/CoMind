import json
import hmac
from http.client import IncompleteRead
from events import receive
import multiprocessing
import os
import tempfile
import time
import unittest
from pathlib import Path

from runtime import apply_credit_window, REPO, database, delegate, inspect_ci, ready, status, steer, tick, wake


def crash(directory):
    db = database(directory)
    tick(db, lambda *_: os._exit(17), now=100)


class OutcomeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = database(self.tmp.name)
        self.addCleanup(self.db.close)
        self.sha = "a" * 40
        self.row = delegate(self.db, 1, self.sha)

    def test_duplicate_and_conflicting_enrollment(self):
        self.assertEqual(delegate(self.db, 1, self.sha), self.row)
        with self.assertRaises(ValueError):
            delegate(self.db, 1, "b" * 40)

    def test_correction_during_read(self):
        def intervene(*args):
            steer(self.db, 1, 1, self.sha, 8, True, "Hold at owner review")
            return "verified", {"result": "superseded"}
        self.assertEqual(tick(self.db, intervene)["state"], "paused")
        self.assertIsNone(status(self.db, 1)["receipt"])
        self.assertIsNone(tick(self.db))
        with self.assertRaises(ValueError):
            steer(self.db, 1, 1, self.sha, 9, False, "stale")
        self.assertEqual(wake(self.db, 1, self.sha)["state"], "paused")

    def test_process_death_and_reclaim(self):
        worker = multiprocessing.get_context("spawn").Process(target=crash, args=(self.tmp.name,))
        worker.start()
        worker.join(10)
        self.assertEqual(worker.exitcode, 17)
        self.assertIsNone(tick(self.db, now=219))
        outcome = tick(self.db, lambda *_: ("verified", {"proof": "fixture"}), now=220)
        self.assertEqual((outcome["attempts"], outcome["state"]), (2, "verified"))
        self.assertIsNone(tick(self.db, now=221))

    def test_credit_event_selects_once_and_respects_pause(self):
        delegate(self.db, 2, self.sha, 9)
        steer(self.db, 1, 1, self.sha, 5, True, "hold")
        expiry = int(time.time()) + 300
        source = "https://account.test/verified"
        first = apply_credit_window(self.db, source, expiry, 2)
        self.assertEqual(first, [{"pr": 2, "revision": 1}])
        delegate(self.db, 3, self.sha, 9)
        self.assertEqual(apply_credit_window(self.db, source, expiry, 2), first)
        with self.assertRaises(ValueError):
            apply_credit_window(self.db, source, int(time.time()), 1)

    def test_queue_bounds_and_order(self):
        delegate(self.db, 2, self.sha, 9)
        self.assertEqual(ready(self.db, 119), [])
        self.assertEqual([r["pr"] for r in ready(self.db, 120)], [2, 1])
        with self.assertRaises(ValueError):
            database(Path(self.tmp.name).parent)

    def test_event_and_bounded_retry(self):
        def failed(*args):
            raise TimeoutError("fixture timeout")
        for n in range(8):
            tick(self.db, failed, now=100)
            with self.assertRaises(ValueError):
                wake(self.db, 1, "b" * 40)
            wake(self.db, 1, self.sha)
        self.assertEqual(status(self.db, 1)["state"], "blocked")
        self.assertIsNone(tick(self.db, now=10000))

    def test_interrupted_response_does_not_stop_independent_work(self):
        delegate(self.db, 2, "b" * 40, 1)

        def interrupted(pr, sha):
            raise IncompleteRead(b"partial")

        self.assertEqual(tick(self.db, interrupted, now=100)["state"], "waiting")
        def success(pr, sha):
            return "verified", {"pr": pr}

        self.assertEqual(tick(self.db, success, now=101)["pr"], 2)
        self.assertIsNone(tick(self.db, success, now=129))
        self.assertEqual(tick(self.db, success, now=130)["attempts"], 2)

    def test_completion_during_read_survives_restart_and_replay(self):
        key = os.urandom(32)
        body = json.dumps({"action": "completed", "repository": {"full_name": REPO},
            "workflow_run": {"id": 13, "run_attempt": 1, "event": "pull_request",
                "head_repository": {"full_name": REPO}, "head_sha": self.sha,
                "pull_requests": [{"number": 1}]}}).encode()
        sig = "sha256=" + hmac.digest(key, body, "sha256").hex()
        listener = database(self.tmp.name)
        self.addCleanup(listener.close)

        def during_read(pr, sha):
            receive(listener, key, sig, "workflow_run", body)
            self.assertIsNone(tick(listener, now=101))
            return "waiting", {}

        first = tick(self.db, during_read, now=100)
        self.assertEqual((first["state"], first["due"]), ("waiting", 0))
        self.db.close()
        replacement = database(self.tmp.name)
        self.addCleanup(replacement.close)
        second = tick(replacement, during_read, now=102)
        self.assertEqual((second["attempts"], second["due"]), (2, 162))
        self.assertIsNone(tick(replacement, now=103))

    def test_signed_event_is_only_a_wake_hint(self):
        key = os.urandom(32)
        body = json.dumps({"action": "completed", "repository": {"full_name": REPO},
            "workflow_run": {"id": 11, "run_attempt": 1, "event": "pull_request", "head_repository": {"full_name": REPO},
            "head_sha": self.sha, "pull_requests": [{"number": 1}]}}).encode()
        sig = "sha256=" + hmac.digest(key, body, "sha256").hex()
        tick(self.db, lambda *_: ("waiting", {}), now=100)
        with self.assertRaises(PermissionError):
            receive(self.db, key, sig, "workflow_run", body + b" ")
        receive(self.db, key, sig, "workflow_run", body)
        receive(self.db, key, sig, "workflow_run", body)
        row = status(self.db, 1)
        self.assertEqual((row["state"], row["attempts"], row["due"]), ("waiting", 1, 0))

    def test_exact_provider_read(self):
        head = {"state": "open", "head": {"repo": {"full_name": REPO}, "sha": self.sha}}
        run = {"id": 1, "head_sha": self.sha, "event": "pull_request", "pull_requests": [{"number": 1}],
               "workflow_id": 123, "name": "CI", "run_attempt": 1, "html_url": "fixture",
               "status": "completed", "conclusion": "success"}
        def verify(runs, final=head):
            responses = iter([head, {"total_count": len(runs), "workflow_runs": runs}, final])
            return inspect_ci(1, self.sha, lambda _: next(responses))[0]
        self.assertEqual(verify([run]), "verified")
        self.assertEqual(verify([run, dict(run, id=2, conclusion="failure")]), "blocked")
        self.assertEqual(verify([dict(run, pull_requests=[])]), "waiting")
        self.assertEqual(verify([run], dict(head, state="closed")), "blocked")
        self.assertEqual(verify([]), "waiting")
        head["base"] = {"repo": {"full_name": REPO}, "sha": "b"*40}
        self.assertEqual(verify([run]), "blocked")
        run["pull_requests"][0]["base"] = {"sha": "b"*40}
        self.assertEqual(verify([run]), "verified")
        self.assertEqual(verify([run], dict(head, base=dict(head["base"], sha="c"*40))), "blocked")


if __name__ == "__main__":
    unittest.main()
