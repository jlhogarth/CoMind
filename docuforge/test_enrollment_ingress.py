import unittest

from enrollment_ingress import readiness
from oauth_callback import CALLBACK, START


class IngressTests(unittest.TestCase):
    def test_only_health_succeeds_and_input_is_never_echoed(self):
        for method, path, query, expected in (
            ("GET", "/health", "", "200"), ("GET", "/health", "code=sensitive", "404"),
            ("GET", START, "", "401"), ("POST", START, "", "404"),
            ("GET", CALLBACK, "code=sensitive", "400"), ("GET", CALLBACK, "", "400"),
            ("POST", CALLBACK, "", "404"), ("GET", "/", "", "404"),
        ):
            with self.subTest(path=path, method=method, query=query):
                result = []
                body = readiness(dict(PATH_INFO=path, REQUEST_METHOD=method, QUERY_STRING=query,
                                      HTTP_AUTHORIZATION="Basic sensitive"),
                                 lambda status, headers: result.extend([status, dict(headers)]))
                self.assertEqual(result[0][:3], expected)
                self.assertEqual(result[1]["Cache-Control"], "no-store")
                self.assertNotIn("sensitive", str((result, body)))
                self.assertNotIn("Location", result[1])
