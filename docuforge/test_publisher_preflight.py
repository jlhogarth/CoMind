from contextlib import closing, redirect_stdout
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from drive import FOLDER_MIME, PublicationError
from live_interruption_test import run
from publish import publish
from publisher_preflight import check, LIMITS, POLICY

FOLDER = 'fixture-private-folder'
NOW = datetime(2026, 12, 10, tzinfo=timezone.utc)


class TestPreflight(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {POLICY: json.dumps(LIMITS)}))
        self.enterContext(redirect_stdout(io.StringIO()))
        self.read = self.enterContext(patch('publisher_preflight.Drive.metadata'))
        self.read.return_value = dict(id=FOLDER, mimeType=FOLDER_MIME, shared=False,
                                      trashed=False, ownedByMe=True, capabilities={"canAddChildren": True})

    def probe(self, previous=None, folder=FOLDER, now=NOW):
        return check(self.root, folder, previous, "fixture-only", now)

    def test_persistent_binding_and_cap(self):
        first = self.probe()
        self.assertFalse(first["publication_allowed"])
        key = first["state_id"]
        for k, folder in [(None, FOLDER), ("other", FOLDER), (key, "another-folder")]:
            with self.assertRaises(PublicationError):
                self.probe(k, folder)
        for _ in range(3):
            self.assertTrue(self.probe(key)["reopened"])
        with self.assertRaisesRegex(PublicationError, "cap"):
            self.probe(key)
        self.assertEqual(self.read.call_count, 4)
        self.assertTrue(self.probe(key, now=NOW.replace(day=11))["reopened"])

    def test_expired_missing_or_changed_policy_blocks_before_read(self):
        with self.assertRaises(PublicationError):
            self.probe(now=datetime.fromisoformat(LIMITS["expires_utc"]))
        for policy in ["", "{}", json.dumps(dict(LIMITS, max_new_spend_usd=1))]:
            os.environ[POLICY] = policy
            with self.assertRaises(PublicationError):
                self.probe()
        self.read.assert_not_called()

    def test_private_owner_required_and_failure_counted(self):
        self.read.return_value["ownedByMe"] = False
        with self.assertRaises(PublicationError):
            self.probe()
        with closing(sqlite3.connect(self.root / "preflight.sqlite3")) as db:
            self.assertEqual(db.execute("SELECT status FROM probe").fetchall(), [("blocked",)])

    def test_policy_blocks_both_publishers(self):
        with self.assertRaisesRegex(PublicationError, "preflight only"):
            publish(None, None, b"{}", "test-policy", FOLDER)
        with self.assertRaisesRegex(PublicationError, "preflight only"):
            run(b"{}", "test-policy", FOLDER, self.root, None)

    def test_missing_prior_state_cannot_reinitialize(self):
        with self.assertRaisesRegex(PublicationError, "Missing prior"):
            self.probe("missing-state")
        self.read.assert_not_called()

    @unittest.skipUnless(hasattr(os, "fork"), "requires a POSIX worker")
    def test_worker_loss_consumes_attempt_without_storing_credentials(self):
        self.read.side_effect = lambda *_: os._exit(71)
        pid = os.fork()
        if pid == 0:
            self.probe()
            os._exit(72)
        self.assertEqual(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]), 71)
        db = self.root / "preflight.sqlite3"
        with closing(sqlite3.connect(db)) as conn:
            key = conn.execute("SELECT id FROM binding").fetchone()[0]
            self.assertEqual(conn.execute("SELECT status FROM probe").fetchall(), [("pending",)])
        self.read.side_effect = None
        self.assertTrue(self.probe(key)["reopened"])
        self.assertNotIn(b"fixture-only", db.read_bytes())
        self.assertEqual(db.stat().st_mode & 0o777, 0o600)
        with closing(sqlite3.connect(db)) as conn:
            self.assertEqual(conn.execute("SELECT status FROM probe ORDER BY rowid").fetchall(),
                             [("pending",), ("verified",)])
