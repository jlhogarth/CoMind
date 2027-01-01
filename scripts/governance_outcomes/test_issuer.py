"""Offline discovery fixtures. No Test user or client credentials."""
import unittest
from urllib.error import HTTPError

from hosted import verify_issuer as check


class IssuerTests(unittest.TestCase):
    def setUp(self):
        self.document = {
            "issuer": check.ISSUER,
            "authorization_endpoint": check.ISSUER + "/oauth/authorize",
            "token_endpoint": check.ISSUER + "/oauth/token",
            "jwks_uri": check.JWKS,
            "response_types_supported": ["code"],
            "code_challenge_methods_supported": ["S256"],
            "scopes_supported": ["openid", "email"],
        }

    def test_discovery_does_not_imply_permissions(self):
        result = check.discovery_report(self.document)
        self.assertTrue(result["valid"])
        self.assertFalse(result["registration_endpoint_present"])
        self.assertEqual(result["scopes_advertised"], {"outcomes.read": False, "outcomes.steer": False})

    def test_issuer_endpoints_pkce_and_registration(self):
        for field, value in (
            ("issuer", "https://other.test"), ("jwks_uri", "https://other.test/keys"),
            ("authorization_endpoint", "https://other.test/start"),
            ("token_endpoint", "https://other.test/token"),
            ("response_types_supported", ["token"]), ("grant_types_supported", []),
            ("code_challenge_methods_supported", ["plain"]),
            ("registration_endpoint", "https://other.test/register"),
        ):
            with self.subTest(field=field):
                result = check.discovery_report(self.document | {field: value})
                self.assertFalse(result["valid"])
                self.assertIn(field, result["missing_or_mismatched"])

    def test_each_endpoint_reported_without_following_supplied_links(self):
        seen = []

        def fetch(url):
            seen.append(url)
            if url == check.DISCOVERY["rfc8414"]:
                raise HTTPError(url, 404, "missing", {}, None)
            if url == check.JWKS:
                return {"keys": []}
            return self.document | {"jwks_uri": "https://other.test/keys"}

        report = check.verify_issuer(fetch)
        self.assertEqual(seen, [*check.DISCOVERY.values(), check.JWKS])
        self.assertEqual(report["rfc8414"]["http_status"], 404)
        self.assertEqual(report["oidc"]["missing_or_mismatched"], ["jwks_uri"])
        self.assertFalse(report["jwks"]["valid"])
        with self.assertRaises(ValueError):
            check.public_get("https://other.test/keys")

    def test_only_public_signature_types_are_reported(self):
        key = {"kty": "RSA", "alg": "RS256", "e": "AQAB", "n": "AQAB"}
        self.assertEqual(check.jwks_report({"keys": [key]})["public_signature_types"], [("RSA", "RS256")])
        self.assertFalse(check.jwks_report({"keys": [key | {"use": "enc"}]})["valid"])
        with self.assertRaises(ValueError):
            check.jwks_report({"keys": [key | {"d": "fixture"}]})
