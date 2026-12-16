from base64 import b64encode, urlsafe_b64encode
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit
from wsgiref.util import setup_testing_defaults
from wsgiref.validate import validator

from oauth_callback import CALLBACK, ENDPOINT, Enrollment, SCOPE, START

ORIGIN = "https://enrollment.example.test"
RESOURCE = "projects/123456/secrets/docuforge-test-grant"
PASSWORD = "fixture-operator-password-for-enrollment"
AUTH = "Basic " + b64encode(("operator:" + PASSWORD).encode()).decode()


class CallbackTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.now = 1000
        self.enrollment = Enrollment(ORIGIN, self.root, "fixture.apps.googleusercontent.com",
            "fixture-client-secret", PASSWORD, RESOURCE, "fixture-sink-token", lambda: self.now)
        self.provider = self.enterContext(patch("oauth_callback.request_json"))

    def call(self, path, method="GET", **options):
        env = {}
        setup_testing_defaults(env)
        env["QUERY_STRING"] = ""
        env.update(PATH_INFO=path, REQUEST_METHOD=method, **options)
        response = []
        app = validator(self.enrollment)
        result = app(env, lambda status, headers: response.extend([status, dict(headers)]))
        try:
            return *response, b"".join(result)
        finally:
            result.close()

    def start(self):
        status, headers, _ = self.call(START, "POST", HTTP_ORIGIN=ORIGIN,
                                       HTTP_AUTHORIZATION=AUTH)
        self.assertEqual(status, "303 See Other")
        auth = parse_qs(urlsplit(headers["Location"]).query)
        self.assertEqual(auth["access_type"], ["offline"])
        self.assertEqual(auth["scope"], [SCOPE])
        self.assertEqual(auth["redirect_uri"], [ORIGIN + CALLBACK])
        self.assertIn("Secure; HttpOnly; SameSite=Lax", headers["Set-Cookie"])
        return auth, headers["Set-Cookie"].split(";")[0]

    def callback(self, auth, cookie, **args):
        return self.call(CALLBACK, HTTP_COOKIE=cookie,
                         QUERY_STRING=urlencode(dict(state=auth["state"][0], **args)))

    def test_ownership_and_cross_site_start(self):
        self.assertTrue(self.call(START)[0].startswith("401"))
        self.assertTrue(self.call(START, "POST", HTTP_AUTHORIZATION=AUTH,
                                  HTTP_ORIGIN="https://wrong.example.test")[0].startswith("404"))
        self.provider.assert_not_called()

    def test_cookie_expiry_and_denial(self):
        auth, cookie = self.start()
        self.assertTrue(self.callback(auth, "other=cookie", code="code")[0].startswith("400"))
        self.now += 600
        self.assertTrue(self.callback(auth, cookie, code="code")[0].startswith("400"))
        auth, cookie = self.start()
        self.assertTrue(self.callback(auth, cookie, error="access_denied")[0].startswith("403"))
        self.provider.assert_not_called()

    def test_offline_grant_stored_once_without_local_secret(self):
        self.provider.side_effect = [{"scope": SCOPE, "refresh_token": "fixture-refresh"},
                                     {"name": RESOURCE + "/versions/1"}]
        auth, cookie = self.start()
        status, headers, body = self.callback(auth, cookie, code="fixture-code")
        self.assertEqual(status, "200 OK")
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertIn("Max-Age=0", headers["Set-Cookie"])
        exchange, store = (c.args for c in self.provider.call_args_list)
        self.assertEqual(exchange[0], ENDPOINT)
        params = parse_qs(exchange[1].decode())
        self.assertEqual(urlsafe_b64encode(sha256(params["code_verifier"][0].encode()).digest())
                         .decode().rstrip("="), auth["code_challenge"][0])
        self.assertTrue(store[0].endswith(RESOURCE + ":addVersion"))
        self.assertEqual(json.loads(store[1])["payload"]["data"],
                         b64encode(b"fixture-refresh").decode())
        self.assertTrue(self.callback(auth, cookie, code="fixture-code")[0].startswith("400"))
        self.assertEqual(self.provider.call_count, 2)
        for secret in (b"fixture-refresh", b"fixture-code", b"fixture-client-secret", b"fixture-sink-token"):
            self.assertNotIn(secret, body + self.enrollment.db.read_bytes())

    def test_uncertain_store_blocks_replay_and_reenrollment(self):
        self.provider.side_effect = [{"scope": SCOPE, "refresh_token": "fixture-refresh"},
                                     TimeoutError("fixture-secret")]
        auth, cookie = self.start()
        status, _, body = self.callback(auth, cookie, code="fixture-code")
        self.assertTrue(status.startswith("502"))
        self.assertNotIn(b"fixture-secret", body)
        self.assertTrue(self.callback(auth, cookie, code="fixture-code")[0].startswith("400"))
        self.assertTrue(self.call(START, "POST", HTTP_ORIGIN=ORIGIN,
                                  HTTP_AUTHORIZATION=AUTH)[0].startswith("409"))
        self.assertEqual(self.provider.call_count, 2)

    def test_broad_scope_stops_before_secret_store(self):
        self.provider.return_value = {"scope": SCOPE + " extra", "refresh_token": "fixture-refresh"}
        auth, cookie = self.start()
        self.assertTrue(self.callback(auth, cookie, code="fixture-code")[0].startswith("502"))
        self.provider.assert_called_once()
