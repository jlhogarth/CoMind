import json
import tempfile
import time
import unittest

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from starlette.testclient import TestClient
from remote import TestOwnerVerifier, server


class TransportTests(unittest.TestCase):
    def test_two_clients_correct_and_denied_clients_have_no_effect(self):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        verifier = TestOwnerVerifier("https://issuer.test", "https://outcomes.test/mcp",
                                     "owner", "test-client", lambda _: key.public_key())
        claims = dict(iss=verifier.issuer, aud=verifier.resource, sub="owner", client_id="test-client",
                      exp=int(time.time())+60, iat=int(time.time()), scope="outcomes.read outcomes.steer")
        def token(**changes):
            return jwt.encode(claims | changes, key, algorithm="RS256", headers={"typ": "at+jwt"})
        def call(client, credential, tool, args):
            return client.post("/mcp", headers={"Authorization": "Bearer " + credential,
                "Accept": "application/json, text/event-stream"}, json={"jsonrpc": "2.0", "id": 1,
                "method": "tools/call", "params": {"name": tool, "arguments": args}})
        with tempfile.TemporaryDirectory() as directory:
            def client():
                return TestClient(server(directory, verifier).streamable_http_app(),
                                  base_url="https://outcomes.test")
            with client() as first, client() as second:
                head = "a" * 40
                args = {"pr": 1, "sha": head, "priority": 4}
                created = call(first, token(), "delegate", args).json()["result"]
                self.assertFalse(created["isError"])
                for changes in ({"sub": "other"}, {"client_id": "other"}, {"aud": "https://other.test"},
                                {"aud": [verifier.resource, "https://other.test"]},
                                {"scope": "openid email"}, {"scope": "outcomes.steer"},
                                {"scope": "outcomes.read other.admin"},
                                {"exp": int(time.time())-10}):
                    self.assertEqual(call(second, token(**changes), "status", {"pr": 1}).status_code, 401)
                args.update(revision=1, paused=True, note="Wait for review")
                denied = call(second, token(scope="outcomes.read"), "steer", args).json()["result"]
                self.assertTrue(denied["isError"])
                self.assertFalse(call(second, token(), "steer", args).json()["result"]["isError"])
                result = call(first, token(), "status", {"pr": 1}).json()["result"]
                self.assertEqual(json.loads(result["content"][0]["text"])["state"], "paused")

                chain = {"prs": [2, 3], "shas": ["b" * 40, "c" * 40], "priority": 5}
                reader = token(scope="outcomes.read")
                denied = call(second, reader, "delegate_chain", chain).json()["result"]
                self.assertTrue(denied["isError"])
                self.assertTrue(call(first, reader, "status", {"pr": 2}).json()["result"]["isError"])
                enrolled = call(first, token(), "delegate_chain", chain).json()["result"]
                self.assertFalse(enrolled["isError"])
                rows = [json.loads(item["text"]) for item in enrolled["content"]]
                self.assertEqual([row["pr"] for row in rows], chain["prs"])
                observed = call(second, reader, "status", {"pr": 3}).json()["result"]
                self.assertEqual(json.loads(observed["content"][0]["text"]), rows[1])
