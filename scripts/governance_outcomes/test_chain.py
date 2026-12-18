"""Synthetic PR fixtures for the private, read-only Test adapter."""
import tempfile
import unittest

from runtime import REPO, database, delegate, delegate_chain, ready, status, steer, tick, wake

PRS = [8, 4, 6]
HEADS = ["a"*40, "b"*40, "c"*40]


def inspect(pr, sha):
    return "verified", dict(repository=REPO, pr=pr, sha=sha,
        base_sha=(["d"*40] + HEADS)[PRS.index(pr)],
        runs=[dict(name="CI", attempt=1, status="completed", conclusion="success")])


class HandoffTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = database(self.tmp.name)
        self.other = database(self.tmp.name)
        self.addCleanup(self.db.close)
        self.addCleanup(self.other.close)
        delegate_chain(self.db, PRS, HEADS, 5)

    def states(self):
        return [status(self.db, pr)["state"] for pr in PRS]

    def test_independent_workers_and_replay(self):
        for i, pr in enumerate(PRS):
            self.assertEqual([r["pr"] for r in ready(self.db, 120)], [pr])
            self.assertEqual(wake(self.db, 6, HEADS[2], "duplicate")["state"], "held" if i < 2 else "ready")
            job = tick(self.other if i % 2 else self.db, inspect)
            self.assertEqual((job["pr"], job["state"]), (pr, "verified"))
            if i:
                self.assertIsNotNone(job["handoff"]["accepted_at"])
                self.assertEqual(job["handoff"]["predecessor"], PRS[i-1])
            delegate_chain(self.other, PRS, HEADS, 5)
        self.assertIsNone(tick(self.other, inspect))
        self.assertEqual(self.db.execute("SELECT count(*) FROM handoffs").fetchone()[0], 2)

    def test_ancestor_attempt_drift_blocks_before_next_target(self):
        tick(self.db, inspect)
        tick(self.db, inspect)
        calls = []
        def drift(pr, sha):
            calls.append(pr)
            state, data = inspect(pr, sha)
            data["runs"][0]["attempt"] += 1
            return state, data
        self.assertEqual(tick(self.db, drift)["state"], "blocked")
        self.assertEqual(calls, [8])
        self.assertIsNone(status(self.db, 6)["handoff"]["accepted_at"])

    def test_pause_cascades_and_fences_in_flight_child(self):
        tick(self.db, inspect)
        def pause(pr, sha):
            if pr == 4:
                self.assertIsNone(tick(self.other, inspect))
                steer(self.other, 8, 1, HEADS[0], 5, True, "Owner paused")
            return inspect(pr, sha)
        self.assertEqual(tick(self.db, pause)["state"], "held")
        self.assertEqual(self.states(), ["paused", "held", "held"])
        self.assertIsNone(tick(self.db, inspect))
        self.assertIsNone(status(self.db, 4)["receipt"])
        steer(self.db, 8, 2, HEADS[0], 5, False, "Resume")
        self.assertEqual(tick(self.db, inspect)["revision"], 3)
        self.assertEqual(tick(self.db, inspect)["handoff"]["source_revision"], 3)
        self.assertEqual(tick(self.db, inspect)["state"], "verified")

    def test_steer_during_revalidation_prevents_target_read(self):
        tick(self.db, inspect)
        def correct(pr, sha):
            self.assertEqual(pr, 8)
            steer(self.other, 8, 1, HEADS[0], 6, True, "Pause before child read")
            return inspect(pr, sha)
        self.assertEqual(tick(self.db, correct)["state"], "held")
        self.assertEqual(self.states(), ["paused", "held", "held"])

    def test_steer_cannot_skip_parent_or_override_pause(self):
        steer(self.db, 4, 1, HEADS[1], 9, False, "Priority only")
        steer(self.db, 6, 2, HEADS[2], 9, True, "Hold this one")
        tick(self.db, inspect)
        tick(self.db, inspect)
        self.assertEqual(self.states(), ["verified", "verified", "paused"])
        self.assertIsNone(tick(self.db, inspect))
        steer(self.db, 6, 3, HEADS[2], 9, False, "Resume")
        self.assertEqual(tick(self.db, inspect)["state"], "verified")

    def test_failed_candidate_or_invalid_receipt_cannot_advance(self):
        bad = inspect(8, HEADS[0])[1]
        bad["runs"][0]["conclusion"] = "failure"
        tick(self.db, lambda *_: ("verified", bad))
        self.assertEqual(self.states(), ["blocked", "held", "held"])
        delegate(self.db, 7, "d"*40)
        self.assertEqual(tick(self.db, lambda *_: ("waiting", {}))["pr"], 7)

    def test_base_mismatch_blocks_next_step(self):
        tick(self.db, inspect)
        def unrelated(pr, sha):
            state, evidence = inspect(pr, sha)
            if pr == 4:
                evidence["base_sha"] = "f"*40
            return state, evidence
        tick(self.db, unrelated)
        self.assertEqual(self.states(), ["verified", "blocked", "held"])

    def test_tampered_handoff_cannot_trigger_any_read(self):
        tick(self.db, inspect)
        self.db.execute("UPDATE handoffs SET digest=''")
        self.assertEqual(tick(self.other, lambda *_: self.fail())["state"], "blocked")
        self.assertIsNone(tick(self.db, inspect))

    def test_expired_claim_replacement_and_stale_completion(self):
        tick(self.db, inspect, now=99)
        def late(pr, sha):
            if pr == 4:
                self.assertIsNone(tick(self.other, inspect, now=219))
                self.assertEqual(tick(self.other, inspect, now=220)["attempts"], 2)
                return "blocked", {}
            return inspect(pr, sha)
        self.assertEqual(tick(self.db, late, now=100)["state"], "verified")
        self.assertEqual(self.states(), ["verified", "verified", "ready"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM handoffs WHERE accepted_at IS NOT NULL").fetchone()[0], 1)
