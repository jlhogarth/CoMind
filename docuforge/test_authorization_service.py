from contextlib import redirect_stdout
from datetime import datetime, timezone, timedelta
import io
import json
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from authorization_service import dispatch
from drive import FOLDER_MIME, PublicationError
from google_renewal import KEYS, RenewalError
from publisher_preflight import LIMITS, POLICY


class AuthorizationTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.config = {POLICY: json.dumps(LIMITS), "DFG_STATE_DIR": str(self.root),
                       "DOCUFORGE_TEST_FOLDER_ID": "fixture-folder",
                       **dict.fromkeys(KEYS, "fixture-sensitive")}
        self.enterContext(patch.dict(os.environ, self.config, clear=True))
        self.out = self.enterContext(redirect_stdout(io.StringIO()))
        self.clock = self.enterContext(patch("authorization_service.datetime", wraps=datetime))
        self.clock.now.return_value = datetime(2026, 12, 10, tzinfo=timezone.utc)
        self.exchange = self.enterContext(patch("publisher_preflight.renew",
                                               return_value=("fixture-access", 300)))
        self.read = self.enterContext(patch("publisher_preflight.Drive.metadata"))
        self.read.return_value = dict(id="fixture-folder", mimeType=FOLDER_MIME,
            shared=False, trashed=False, ownedByMe=True, capabilities={"canAddChildren": True})

    def probe(self, state=None, operation="dfg-request-001"):
        return dispatch("DFG-003", "Test", "probe", state, operation)

    def status(self, state=None):
        return dispatch("DFG-003", "Test", "health", state)["status"]

    def test_health_and_isolation(self):
        self.assertEqual(self.status(), "uninitialized")
        for args in (("PRISM", "Test", "probe"), ("DFG-003", "Production", "probe"),
                     ("DFG-003", "Test", "publish")):
            with self.assertRaises(PublicationError):
                dispatch(*args, operation="dfg-request-001")
        with self.assertRaises(PublicationError):
            self.probe(operation="bad")
        self.assertFalse(list(self.root.iterdir()))
        self.exchange.assert_not_called()

    def test_response_loss_and_expiry(self):
        first = self.probe()
        key = first["state_id"]
        self.assertEqual(self.status(key), "recent_probe_only")
        self.clock.now.return_value += timedelta(seconds=300)
        self.assertEqual(self.status(key), "renewal_due")
        prior = self.probe(key)
        self.assertEqual(prior["probe_id"], first["probe_id"])
        self.assertEqual(prior["status"], "historical_receipt")
        self.assertEqual(self.exchange.call_count, 1)
        self.read.assert_called_once()
        fresh = self.probe(key, "dfg-request-002")
        self.assertNotEqual(fresh["probe_id"], prior["probe_id"])
        self.assertEqual(self.status(key), "recent_probe_only")
        self.assertNotIn("fixture-", self.out.getvalue() + str(prior))
        self.clock.now.return_value += timedelta(days=5)
        with self.assertRaisesRegex(PublicationError, "expired"):
            self.status(key)

    def test_grant_failure_stops_other_requests(self):
        self.exchange.side_effect = RenewalError("grant rejected")
        with self.assertRaises(RenewalError):
            self.probe()
        key = json.loads(self.out.getvalue())["state_id"]
        self.assertEqual(self.status(key), "reconciliation_required")
        with self.assertRaisesRegex(PublicationError, "Reconcile"):
            self.probe(key, "dfg-request-002")
        self.exchange.assert_called_once()

    @unittest.skipUnless(hasattr(os, "fork"), "POSIX worker")
    def test_loss_during_exchange(self):
        self.exchange.side_effect = lambda: os._exit(71)
        pid = os.fork()
        if pid == 0:
            self.probe()
            os._exit(72)
        self.assertEqual(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]), 71)
        with sqlite3.connect(self.root / "preflight.sqlite3") as conn:
            key = conn.execute("SELECT id FROM binding").fetchone()[0]
        self.exchange.side_effect = None
        self.assertEqual(self.status(key), "reconciliation_required")
        for op in ("dfg-request-001", "dfg-request-002"):
            with self.assertRaisesRegex(PublicationError, "Reconcile"):
                self.probe(key, op)
        self.exchange.assert_not_called()
