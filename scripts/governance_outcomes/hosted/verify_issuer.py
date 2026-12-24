"""Inspect public Foundry Test discovery metadata only. No client or grant is created."""
import json
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener


ORIGIN = "https://xqpbvkoidkpdgjwzlpxh.supabase.co"
ISSUER = ORIGIN + "/auth/v1"
JWKS = ISSUER + "/.well-known/jwks.json"
DISCOVERY = {
    "rfc8414": ORIGIN + "/.well-known/oauth-authorization-server/auth/v1",
    "oidc": ISSUER + "/.well-known/openid-configuration",
}
SCOPES = ("outcomes.read", "outcomes.steer")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def public_get(url):
    if url not in (*DISCOVERY.values(), JWKS):
        raise ValueError("Unrecognized metadata endpoint")
    opener = build_opener(NoRedirect())
    request = Request(url, headers={"Accept": "application/json"}, method="GET")
    with opener.open(request, timeout=8) as response:
        if response.status != 200:
            raise ValueError("Unexpected status")
        body = response.read(131073)
        if len(body) > 131072:
            raise ValueError("Oversized metadata")
    return json.loads(body)


def strings(obj, field):
    values = obj.get(field, [])
    if not isinstance(values, list) or not all(isinstance(x, str) for x in values):
        raise ValueError("Malformed metadata array")
    return values


def discovery_report(data):
    expected = {"issuer": ISSUER, "authorization_endpoint": ISSUER + "/oauth/authorize",
                "token_endpoint": ISSUER + "/oauth/token", "jwks_uri": JWKS}
    failures = [field for field, value in expected.items() if data.get(field) != value]
    for field, value in (("response_types_supported", "code"),
                         ("code_challenge_methods_supported", "S256"),
                         ("grant_types_supported", "authorization_code")):
        # RFC 8414 and OIDC Discovery default to authorization_code and implicit.
        if field == "grant_types_supported" and field not in data:
            continue
        if value not in strings(data, field):
            failures.append(field)
    scopes = strings(data, "scopes_supported")
    if data.get("registration_endpoint"):
        failures.append("registration_endpoint")
    return {
        "valid": not failures,
        "missing_or_mismatched": failures,
        "registration_endpoint_present": bool(data.get("registration_endpoint")),
        "identity_scopes": sorted(set(scopes) & {"openid", "profile", "email", "phone"}),
        "scopes_advertised": {scope: scope in scopes for scope in SCOPES},
        "id_token_signing_algorithms": strings(data, "id_token_signing_alg_values_supported"),
    }


def jwks_report(data):
    keys = data.get("keys")
    if not isinstance(keys, list) or not all(isinstance(k, dict) for k in keys):
        raise ValueError("Malformed key set")
    types = set()
    for key in keys:
        if set(key).intersection(("d", "p", "q", "dp", "dq", "qi", "oth", "k")):
            raise ValueError("Nonpublic material")
        if key.get("use", "sig") != "sig" or (
                "key_ops" in key and "verify" not in strings(key, "key_ops")):
            continue
        required = {"RSA": ("n", "e"), "EC": ("crv", "x", "y"), "OKP": ("crv", "x")}.get(key.get("kty"))
        if required and all(isinstance(key.get(k), str) and key[k] for k in required):
            alg = key.get("alg", "unspecified")
            if isinstance(alg, str) and alg != "none":
                types.add((key["kty"], alg))
    return {"valid": bool(types), "public_signature_types": sorted(types)}


def verify_issuer(fetch=public_get):
    """Inject a URL-to-dict function for offline tests. Never follow metadata links."""
    report = {}
    for name, url in {**DISCOVERY, "jwks": JWKS}.items():
        try:
            data = fetch(url)
            if not isinstance(data, dict):
                raise ValueError("Invalid metadata object")
            report[name] = jwks_report(data) if name == "jwks" else discovery_report(data)
        except HTTPError as exc:
            report[name] = {"valid": False, "http_status": exc.code}
            exc.close()
        except (OSError, ValueError, TypeError, RecursionError, HTTPException) as exc:
            report[name] = {"valid": False, "error": type(exc).__name__}
    return report


if __name__ == "__main__":
    results = verify_issuer()
    print(json.dumps(results, indent=2))
    print("Public metadata only. Registration, grants and access-token compatibility remain unverified.")
    raise SystemExit(0 if all(result["valid"] for result in results.values()) else 1)
