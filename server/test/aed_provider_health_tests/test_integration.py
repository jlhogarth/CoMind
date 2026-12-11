import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
from dataclasses import replace
from pathlib import Path
import sqlite3
import tempfile
import unittest

from aed_monitor_store import validated
from aed_provider_health import ProviderLedger, correlation
from .fixtures import RULE, START, detail, envelope
from .watch_contract import Watch, WatchState, verified_request


class ProviderHealthTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.db = self.root / "provider.sqlite"
        self.ledger = ProviderLedger(self.db, RULE)
        self.trigger = detail("triggered")
        self.resolve = detail("resolved", START + 180)

    def make_archive(self, execution_id, invalid=False):
        archive = self.root / (execution_id + ".jsonl")
        common = {"schema": "comind.aed.transaction.v1", "execution_id": execution_id}
        def timestamp(at):
            return datetime.fromtimestamp(at, timezone.utc).isoformat()

        rows = [
            {**common, "sequence": 1, "kind": "event", "provider": "openai",
             "at": timestamp(START - 30), "elapsed_ms": 0},
            {**common, "sequence": 3 if invalid else 2, "kind": "exited", "returncode": 0,
             "at": timestamp(START), "elapsed_ms": 30000},
        ]
        archive.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
        return archive

    def rows(self, table):
        with sqlite3.connect(self.db) as db:
            return db.execute("SELECT * FROM " + table).fetchall()

    def send(self, webhook_id, snapshot, status=200):
        return self.ledger.webhook(webhook_id, envelope(snapshot), status, snapshot if status == 200 else None)

    def assert_phase(self, expected):
        transition = self.ledger.latest()
        self.assertEqual(expected, transition.phase if transition else "unknown")

    def test_email_arrival_and_restart_readback(self):
        self.assertEqual("applied", self.ledger.email("synthetic-message-1", self.trigger))
        self.ledger = ProviderLedger(self.db, RULE)
        self.assert_phase("triggered")
        last = self.ledger.latest()
        self.assertEqual((0.06, 100, 6), (last.value, last.requests, last.errors))

    def test_duplicate_delivery_and_distinct_webhook_and_email_receipt(self):
        self.assertEqual("applied", self.send("wh_synthetic_1", self.trigger))
        self.ledger = ProviderLedger(self.db, RULE)
        self.assertEqual("duplicate_delivery", self.send("wh_synthetic_1", self.trigger))
        self.assertEqual("duplicate_transition", self.send("wh_synthetic_2", self.trigger))
        self.assertEqual("duplicate_transition", self.ledger.email("synthetic-message-1", self.trigger))
        self.assertEqual("duplicate_delivery", self.ledger.email("synthetic-message-1", self.trigger))
        self.assertEqual(1, len(self.rows("transition")))
        self.assertEqual(3, len(self.rows("delivery")))

    def test_concurrent_duplicate_creates_one_transition(self):
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda _: self.send("wh_synthetic_1", self.trigger), range(12)))
        self.assertEqual(1, results.count("applied"))
        self.assertEqual(11, results.count("duplicate_delivery"))

    def test_threshold_recovery_and_late_trigger_stays_resolved(self):
        self.assertEqual("applied", self.send("wh_synthetic_2", self.resolve))
        self.assertEqual("late", self.send("wh_synthetic_1", self.trigger))
        self.assertEqual("duplicate_delivery", self.send("wh_synthetic_2", self.resolve))
        self.assert_phase("resolved")
        self.assertEqual(2, len(self.rows("transition")))
        self.assertEqual((0.05, 100), (self.ledger.latest().value, self.ledger.latest().requests))

    def test_recovery_updates_only_affected_traffic_group(self):
        self.send("wh_synthetic_1", self.trigger)
        grouped_trigger = detail("triggered", suffix="other-trigger", model="synthetic-model", tier="standard")
        grouped_resolve = detail("resolved", START + 180, "other-resolve", "synthetic-model", "standard")
        self.send("wh_synthetic_2", grouped_trigger)
        self.send("wh_synthetic_3", grouped_resolve)
        self.assertEqual("resolved", self.ledger.latest("synthetic-model", "standard").phase)
        self.assert_phase("triggered")

    def test_new_trigger_after_recovery(self):
        self.send("wh_synthetic_1", self.trigger)
        self.send("wh_synthetic_2", self.resolve)
        self.assertEqual("applied", self.send("wh_synthetic_3", detail("triggered", START + 300, "new")))
        self.assert_phase("triggered")

    def test_missing_detail_permissions_do_not_resolve_and_can_reconcile(self):
        self.send("wh_synthetic_1", self.trigger)
        for status in (401, 403):
            self.assertEqual("detail_permission_missing", self.send("wh_synthetic_2", self.resolve, status))
            self.assert_phase("triggered")
        self.ledger = ProviderLedger(self.db, RULE)
        self.assertEqual("applied", self.send("wh_synthetic_2", self.resolve))
        self.assert_phase("resolved")

    def test_dashboard_sample_webhook_and_transient_details_preserve_unknown(self):
        for code, expected in ((404, "detail_unavailable"), (429, "detail_temporarily_unavailable"),
                               (503, "detail_temporarily_unavailable")):
            with self.subTest(code=code):
                self.assertEqual(expected, self.send("wh_synthetic_1", self.trigger, code))
                self.assert_phase("unknown")
        self.assertFalse(self.rows("transition"))

    def test_conflicting_delivery_and_notification_identity_fail_closed(self):
        self.send("wh_synthetic_1", self.trigger)
        with self.assertRaisesRegex(ValueError, "conflicting transport delivery"):
            self.send("wh_synthetic_1", self.resolve)
        overwritten = detail("triggered", START + 60)
        with self.assertRaisesRegex(ValueError, "conflicting notification snapshot"):
            self.send("wh_synthetic_2", overwritten)
        with self.assertRaisesRegex(ValueError, "detail identity"):
            self.ledger.webhook("wh_synthetic_3", envelope(self.resolve), 200, self.trigger)
        self.assertEqual(1, len(self.rows("transition")))

    def test_contradictory_equal_time_does_not_override_state(self):
        self.send("wh_synthetic_1", self.trigger)
        with self.assertRaisesRegex(ValueError, "same provider time"):
            self.send("wh_synthetic_2", detail("resolved"))
        self.assert_phase("triggered")

    def test_wrong_scope_and_insufficient_traffic_cannot_change_state(self):
        for section, name, value in (
            ("dimensions", "project_id", "proj_unapproved_synthetic"),
            ("dimensions", "http_status", 503),
            ("measurement", "request_count", 99),
            ("measurement", "threshold", 0.1),
            ("measurement", "value", 0.9),
            ("window", "started_at", START - 300),
        ):
            snapshot = detail("triggered")
            snapshot[section][name] = value
            with self.subTest(field=name), self.assertRaises(ValueError):
                self.ledger.email("synthetic-message-1", snapshot)
        self.assert_phase("unknown")
        self.assertFalse(self.rows("transition"))

    def test_ambiguous_and_single_execution_correlation_are_read_only(self):
        a = self.make_archive("a" * 24)
        b = self.make_archive("b" * 24)
        original = (a.read_bytes(), b.read_bytes())
        a_row, b_row = (verified_request(p, validated) for p in (a, b))
        self.send("wh_synthetic_1", self.trigger)
        transition = self.ledger.latest()
        self.assertEqual("ambiguous", correlation(transition, RULE, [a_row, b_row]))
        self.assertEqual("context_only", correlation(transition, RULE, [a_row, a_row]))
        self.assertEqual("none", correlation(transition, RULE, [
            replace(a_row, organization="org_other_synthetic"),
            replace(b_row, project="proj_other_synthetic"),
            replace(a_row, provider_request_at=START),
        ]))
        watch = Watch()
        self.assertEqual("suppressed", watch.run(None, WatchState()))
        self.assertEqual("suppressed", watch.run(a_row, WatchState(post_deadline_monitor_healthy=False)))
        self.assertEqual({}, watch.claims)
        self.assertEqual([], watch.alerts)
        self.assertEqual(original, (a.read_bytes(), b.read_bytes()))
        self.assertEqual({"delivery", "transition", "notification"}, self.sqlite_tables())

    def sqlite_tables(self):
        with sqlite3.connect(self.db) as db:
            return {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}

    def test_independent_escalation_is_invariant_to_provider_state(self):
        archive = self.make_archive("c" * 24)
        execution = verified_request(archive, validated)
        actual_outcomes = []
        phases = ("unknown", "triggered", "resolved")
        for phase in phases:
            if phase == "triggered":
                self.send("wh_synthetic_1", self.trigger)
            if phase == "resolved":
                self.send("wh_synthetic_2", self.resolve)
            self.assert_phase(phase)
            watch = Watch()
            for state in (
                WatchState(expected_to_progress=False),
                WatchState(post_deadline_monitor_healthy=False),
                WatchState(accepted_progress_after_deadline=True),
                WatchState(recovery_in_progress=True),
                WatchState(intentionally_waiting=True),
                WatchState(observed_after_baseline=False),
            ):
                self.assertEqual("suppressed", watch.run(execution, state))
            self.assertEqual([], watch.alerts)
            self.assertEqual("alerted", watch.run(execution, WatchState()))
            self.assertEqual("suppressed", watch.run(execution, WatchState()))
            self.assertEqual(1, len(watch.alerts))
            token = sha256(execution.execution_id.encode("utf-8")).hexdigest()
            self.assertEqual(f"comind:aed-intervention-alert:{RULE.project}:{token}",
                             watch.alerts[0]["source_ref"])
            actual_outcomes.append(watch.alerts)
        self.assertEqual([actual_outcomes[0]] * len(phases), actual_outcomes)

    def test_uncertain_claim_readback_suppresses_repeat_alert(self):
        execution = verified_request(self.make_archive("d" * 24), validated)
        watch = Watch()
        self.assertEqual("suppressed", watch.run(execution, WatchState(), claim_readback=False))
        self.assertEqual("suppressed", watch.run(execution, WatchState()))
        self.assertEqual(1, len(watch.claims))
        self.assertFalse(watch.alerts)

    def test_ambiguous_provider_and_missing_details_cannot_suppress_verified_own_run(self):
        execution = verified_request(self.make_archive("f" * 24), validated)
        self.send("wh_synthetic_1", self.trigger)
        self.assertEqual("ambiguous", correlation(
            self.ledger.latest(), RULE, [execution, replace(execution, execution_id="1" * 24)],
        ))
        self.assertEqual("detail_permission_missing", self.send("wh_synthetic_2", self.resolve, 403))
        self.assertEqual("alerted", Watch().run(execution, WatchState()))

    def test_canonical_validator_rejects_sequence_gap(self):
        with self.assertRaisesRegex(ValueError, "noncontiguous sequence"):
            validated(self.make_archive("e" * 24, invalid=True))

    def test_documented_threshold_sequence_synthetic_replay(self):
        samples = [
            (100, 6), (99, 6), (100, 6), (100, 6),
            (100, 5), None, (100, 5), (100, 5),
        ]
        pending = None
        active = False
        outcomes = []
        for minute, sample in enumerate(samples):
            target = None
            if sample is not None and sample[0] >= 100:
                desired = sample[1] / sample[0] > RULE.threshold
                if active != desired:
                    target = desired
            if target is not None and target == pending:
                active = target
                phase = "triggered" if active else "resolved"
                snapshot = detail(phase, START + minute * 60)
                outcomes.append((minute, self.ledger.email("synthetic-message-" + str(minute), snapshot)))
                pending = None
            else:
                pending = target
        self.assertEqual([(3, "applied"), (7, "applied")], outcomes)
        self.assert_phase("resolved")
