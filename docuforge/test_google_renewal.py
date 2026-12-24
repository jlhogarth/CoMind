from contextlib import redirect_stdout
from datetime import datetime, timezone
import io
import json
import os
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs

from drive import FOLDER_MIME, PublicationError
from google_renewal import ENDPOINT, KEYS, SCOPE, RenewalError
from publisher_preflight import check, LIMITS, POLICY

NOW = datetime(2026, 12, 10, tzinfo=timezone.utc)
FOLDER = "fixture-private-folder"
CONFIG = dict(zip(KEYS, ("fixture.apps.googleusercontent.com", "fixture-secret", "fixture-grant")))
GOOD = dict(access_token="fixture-access", expires_in=3599, token_type="Bearer", scope=SCOPE)


class RenewalTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {POLICY: json.dumps(LIMITS)}, clear=True))
        self.output = self.enterContext(redirect_stdout(io.StringIO()))
        self.exchange = self.enterContext(patch("google_renewal.build_opener")).return_value.open
        self.response = self.exchange.return_value.__enter__.return_value
        self.response.status = 200
        self.response.geturl.return_value = ENDPOINT
        self.response.read.return_value = json.dumps(GOOD).encode()
        self.read = self.enterContext(patch("publisher_preflight.Drive.metadata", autospec=True))
        self.read.return_value = dict(id=FOLDER, mimeType=FOLDER_MIME, shared=False,
                                      trashed=False, ownedByMe=True, capabilities={"canAddChildren": True})

    def probe(self, previous=None, token=None, now=NOW):
        os.environ.update(CONFIG)
        return check(self.root, FOLDER, previous, token, now, renewable=True)

    def test_replacement_renews_and_uses_new_token(self):
        def intent_first(*args, **kwargs):
            with sqlite3.connect(self.root / "preflight.sqlite3") as db:
                self.assertEqual(db.execute("SELECT status FROM probe ORDER BY rowid DESC").fetchone(),
                                 ("pending",))
            return self.exchange.return_value
        self.exchange.side_effect = intent_first
        first = self.probe()
        self.assertEqual(first["renewed_lifetime_seconds"], 3599)
        req = self.exchange.call_args.args[0]
        self.assertEqual((req.full_url, req.method), (ENDPOINT, "POST"))
        self.assertEqual(parse_qs(req.data.decode())["grant_type"], ["refresh_token"])
        self.assertTrue(all(k not in os.environ for k in KEYS))
        self.response.read.return_value = json.dumps(dict(GOOD, access_token="fixture-next")).encode()
        second = self.probe(first["state_id"])
        self.assertTrue(second["reopened"])
        self.assertFalse(second["publication_allowed"])
        self.assertEqual(self.exchange.call_count, 2)
        self.assertEqual(self.read.call_args.args[0]._headers["Authorization"], "Bearer fixture-next")
        evidence = (self.output.getvalue() + str(first) + str(second)).encode()
        evidence += (self.root / "preflight.sqlite3").read_bytes()
        for value in (*CONFIG.values(), "fixture-access", "fixture-next"):
            self.assertNotIn(value.encode(), evidence)

    def test_before_exchange(self):
        for options in (dict(token="other"), dict(previous="missing"),
                        dict(now=datetime.fromisoformat(LIMITS["expires_utc"]))):
            with self.assertRaises(PublicationError):
                self.probe(**options)
        self.exchange.assert_not_called()

    def test_invalid_grant_no_replay_or_secret_in_error(self):
        self.exchange.side_effect = HTTPError(ENDPOINT, 400, "fixture-secret", {},
            io.BytesIO(b'{"error":"invalid_grant","error_description":"fixture-grant"}'))
        with self.assertRaisesRegex(RenewalError, "consent") as error:
            self.probe()
        self.assertNotIn("fixture", str(error.exception))
        self.exchange.assert_called_once()
        self.read.assert_not_called()

    def test_failed_attempts_count_and_block_excess(self):
        key = None
        for delta in ({"scope": SCOPE + " other"}, {"expires_in": 0},
                      {"refresh_token": "rotated"}, {"access_token": "bad\nheader"}):
            self.response.read.return_value = json.dumps(dict(GOOD, **delta)).encode()
            with self.assertRaises(RenewalError):
                self.probe(key)
            key = json.loads(self.output.getvalue().splitlines()[-1])["state_id"]
        with self.assertRaisesRegex(PublicationError, "cap"):
            self.probe(key)
        self.assertEqual(self.exchange.call_count, 4)
        self.read.assert_not_called()

    def test_transport_redaction(self):
        self.exchange.side_effect = TimeoutError("fixture-grant")
        with self.assertRaisesRegex(RenewalError, "uncertain") as error:
            self.probe()
        self.assertNotIn("fixture", str(error.exception))
        self.exchange.assert_called_once()
        self.read.assert_not_called()
