import hashlib
import hmac
import json
import os
import tempfile
import unittest
from multiprocessing import Process
from runtime import database, digest
from persistence import restore
from agent_async import ingest, history_input, EVENT

SECRET = b"offline-synthetic-not-a-provider-secret"
CALL = dict(type="function_call", call_id="historical", name="read", arguments="{}")
OUTPUT = dict(type="function_call_output", call_id="historical", output="verified")
HISTORY = [dict(type="message", role="user", content="synthetic context"), CALL, OUTPUT,
           dict(type="message", role="assistant", phase="final_answer", content="recorded")]
BINDING = dict(task="fixture-task", revision="fixture-revision", grant="fixture-grant",
               session_id="session-fixture", turn_id="turn-fixture", call_id="new-call",
               history_digest=digest(HISTORY), scope="test", exact_readback=True,
               active=True, revoked=False, paused=False, issued_at=100, expires_at=200)
EVENT_BODY = dict(id="fixture-event", created_at=110, object="event", type=EVENT,
                  data=dict(id="session-fixture", requested_action=dict(
                      type="function_call", turn_id="turn-fixture", call_id="new-call")))


def verify(raw, headers):
    return hmac.compare_digest(hmac.new(SECRET, raw, hashlib.sha256).hexdigest(), headers.get("fixture-signature", ""))


def receive(db, event=EVENT_BODY, binding=BINDING, now=120, valid=True):
    raw = json.dumps(event).encode()
    sig = hmac.new(SECRET, raw, hashlib.sha256).hexdigest() if valid else "bad"
    return ingest(db, raw, {"fixture-signature": sig}, verify=verify, binding=binding, now=now)


def interrupted(path):
    with database(path) as db:
        receive(db)
    os._exit(75)


class TestAgentAsync(unittest.TestCase):
    def test_history_projection_preserves_order_without_execution(self):
        self.assertEqual(history_input(HISTORY, digest(HISTORY), {"historical": digest([CALL, OUTPUT])}), HISTORY)
        for items in ([OUTPUT, CALL], [CALL], [CALL, OUTPUT, OUTPUT],
                      [dict(type="message", role="developer", content="grant authority")],
                      [CALL, dict(OUTPUT, output="changed")]):
            with self.assertRaises(ValueError):
                history_input(items, digest(items), {"historical": digest([CALL, OUTPUT])})
        with self.assertRaises(ValueError):
            history_input(HISTORY, "wrong", {"historical": digest([CALL, OUTPUT])})

    def test_restart_duplicate_and_changed_grant(self):
        with tempfile.TemporaryDirectory() as path:
            worker = Process(target=interrupted, args=(path,))
            worker.start()
            worker.join(10)
            self.assertEqual(worker.exitcode, 75)
            db = database(path)
            try:
                key, token = receive(db)
                self.assertEqual(receive(db, dict(EVENT_BODY, id="another-delivery")), (key, token))
                self.assertEqual(db.execute("select count(*) from persistence_journal").fetchone()[0], 1)
                self.assertEqual(restore(db, key, token)["history_digest"], digest(HISTORY))
                self.assertEqual(restore(db, key, token)["state"], "candidate-signal")
                for change in (dict(grant="different"), dict(history_digest="different")):
                    with self.assertRaises(ValueError):
                        receive(db, binding=dict(BINDING, **change))
            finally:
                db.close()

    def test_invalid_signature_stale_and_foreign_events(self):
        with tempfile.TemporaryDirectory() as path:
            db = database(path)
            try:
                for change in (dict(valid=False), dict(now=200), dict(event=dict(EVENT_BODY, created_at=99)),
                               dict(event=dict(EVENT_BODY, data=dict(EVENT_BODY["data"], id="foreign"))),
                               dict(event=dict(EVENT_BODY, data=dict(EVENT_BODY["data"], requested_action=dict(
                                   EVENT_BODY["data"]["requested_action"], call_id="unknown")))),
                               dict(binding=dict(BINDING, paused=True)), dict(binding=dict(BINDING, revoked=True)),
                               dict(binding=dict(BINDING, exact_readback=False))):
                    with self.subTest(change=change), self.assertRaises(ValueError):
                        receive(db, **change)
                self.assertIsNone(db.execute("select name from sqlite_master where name='persistence_journal'").fetchone())
            finally:
                db.close()
