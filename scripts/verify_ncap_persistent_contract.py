"""Synthetic NCAP-001 contract tests only. All HTTP requests terminate in MockTransport."""
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

import httpx2
from openai import OpenAI
from openai_agents.codex import ItemCompleted, RunRetrying, TextDelta
from openai_agents.codex.extensions.output import StreamText
from openai_agents.codex.items import MessageItem


class Contract(unittest.TestCase):
    def setUp(self):
        self.trace = []
        self.answers = []
        self.client = OpenAI(api_key="synthetic", base_url="https://fixture.invalid/v1/",
                             max_retries=0, http_client=httpx2.Client(
                                 trust_env=False, transport=httpx2.MockTransport(self.dispatch)))
        self.addCleanup(self.client.close)

    def dispatch(self, request):
        method, path, data = self.answers.pop(0)
        self.assertEqual((request.method, request.url.path), (method, "/v1/" + path))
        self.trace.append(json.loads(request.content or b"{}"))
        if isinstance(data, Exception):
            raise data
        return httpx2.Response(200, json=data)

    def tearDown(self):
        self.assertEqual(self.answers, [])

    def test_deadline_and_lost_connection(self):
        import openai

        cutoff = "2026-12-12T12:00:00Z"
        deadline = dict(type="reasoning_deadline", reason="activated", id="rd_test", deadline=cutoff)
        def snapshot(status, **fields):
            return dict(id="resp_test", object="response", status=status, **fields)

        self.answers = [
            ("POST", "responses", snapshot("queued", output=[])),
            ("GET", "responses/resp_test", snapshot("in_progress", output=[deadline])),
            ("GET", "responses/resp_test", httpx2.ReadError("synthetic disconnect")),
            ("GET", "responses/resp_test", snapshot("completed", output=[deadline])),
            ("POST", "responses", dict(id="resp_next", object="response", status="incomplete",
                                      incomplete_details=dict(reason="reasoning_deadline_exceeded"), output=[])),
        ]
        config = dict(model="gpt-6.3-astra", background=True, tools=[dict(type="clock")],
                      reasoning=dict(experimental=dict(persistent=dict(deadline="24h"))))
        api = self.client.responses
        queued = api.create(input="Synthetic checkpoint", **config)
        self.assertEqual(queued.status, "queued")
        running = api.retrieve(queued.id)
        self.assertEqual(running.status, "in_progress")
        self.assertEqual(running.output[0].reason, "activated")
        with self.assertRaises(openai.APIConnectionError):
            api.retrieve(queued.id)
        settled = api.retrieve(queued.id)
        self.assertEqual((settled.id, settled.status), (queued.id, "completed"))
        self.assertEqual(settled.output[0].deadline, running.output[0].deadline)
        self.assertEqual(settled.output[0].deadline, cutoff)
        expired = api.create(previous_response_id=settled.id,
                             input=[dict(role="developer", content="Synthetic mid-turn update")], **config)
        self.assertEqual((expired.status, expired.incomplete_details.reason),
                         ("incomplete", "reasoning_deadline_exceeded"))
        for body in (self.trace[0], self.trace[-1]):
            self.assertEqual({k: body[k] for k in config}, config)
            self.assertNotIn("conversation", body)
        self.assertEqual(self.trace[-1]["previous_response_id"], queued.id)

    def test_cancel_ack_lost(self):
        import openai

        self.answers = [
            ("POST", "responses/resp_test/cancel", httpx2.ReadError("synthetic lost reply")),
            ("GET", "responses/resp_test", dict(id="resp_test", object="response", status="cancelled")),
        ]
        with self.assertRaises(openai.APIConnectionError):
            self.client.responses.cancel("resp_test")
        self.assertEqual(self.client.responses.retrieve("resp_test").status, "cancelled")

    def test_replay(self):
        # This is a local SQLite receipt, never a claim about a remote tool effect.
        with tempfile.TemporaryDirectory() as path:
            db = Path(path) / "test.sqlite"
            with sqlite3.connect(db) as conn:
                conn.execute("CREATE TABLE receipt (operation TEXT PRIMARY KEY, result TEXT)")
            conn.close()
            for attempt in range(2):
                display = StreamText()
                display.update(TextDelta(item_id="first", delta="provisional"))
                display.update(RunRetrying(message="Retrying", code="stream", additional_details=None))
                self.assertEqual(display.text, "")
                final = ItemCompleted(item=MessageItem(id="second", raw={}, role="assistant", text="settled"))
                self.assertEqual(display.update(final), "settled")
                with sqlite3.connect(db) as conn:
                    written = conn.execute("INSERT INTO receipt VALUES (?,?) ON CONFLICT DO NOTHING",
                                           ("synthetic-operation", final.item.text))
                    self.assertEqual(written.rowcount, 1 - attempt)
                conn.close()
            with sqlite3.connect(db) as conn:
                self.assertEqual(conn.execute("SELECT * FROM receipt").fetchall(),
                                 [("synthetic-operation", "settled")])
            conn.close()

    def test_settings_diff(self):
        # Synthetic Standard-only policy. No dashboard, account or operational policy is read.
        for tiers, creation, expected in [
            ([], dict(service_account_keys=dict(allowed=False), user_owned_project_keys=dict(allowed=False)), []),
            ("all", dict(service_account_keys=dict(allowed=True), user_owned_project_keys=dict(allowed=False)),
             ["tiers", "service_account_keys"]),
            ([], None, ["creation_unknown"]),
        ]:
            self.answers.extend([
                ("GET", "organization/service_tier_settings", dict(enabled_tiers=tiers)),
                ("GET", "organization/api_key_settings", dict(creation=creation)),
            ])
            observed = self.client.get("/organization/service_tier_settings", cast_to=dict)
            keys = self.client.get("/organization/api_key_settings", cast_to=dict)["creation"]
            diff = [] if observed["enabled_tiers"] == [] else ["tiers"]
            if keys is None:
                diff.append("creation_unknown")
            else:
                diff.extend(k for k in ("service_account_keys", "user_owned_project_keys")
                            if keys[k]["allowed"] is not False)
            self.assertEqual(diff, expected)


if __name__ == "__main__":
    unittest.main()
