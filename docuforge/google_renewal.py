"""Single-use Google OAuth exchange for the isolated Test preflight."""
import json
import os
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, build_opener

from drive import NoRedirect, PublicationError

ENDPOINT = "https://oauth2.googleapis.com/token"
SCOPE = "https://www.googleapis.com/auth/drive.file"
KEYS = ("DFG_GOOGLE_CLIENT_ID", "DFG_GOOGLE_CLIENT_SECRET", "DFG_GOOGLE_REFRESH_TOKEN")


class RenewalError(PublicationError):
    """Only fixed, non-sensitive diagnostics may leave this module."""


def renew():
    client, secret, grant = (os.environ.pop(key, "") for key in KEYS)
    if not client.endswith(".apps.googleusercontent.com") or not all(
            v and v.isascii() and v.isprintable() and not any(c.isspace() for c in v)
            for v in (client, secret, grant)):
        raise RenewalError("Missing or invalid sealed Google OAuth configuration")
    data = urlencode(dict(client_id=client, client_secret=secret,
                          refresh_token=grant, grant_type="refresh_token")).encode("ascii")
    request = Request(ENDPOINT, data=data, headers={"Accept": "application/json",
                      "Content-Type": "application/x-www-form-urlencoded"}, method="POST")
    try:
        with build_opener(NoRedirect()).open(request, timeout=15) as response:
            if response.status != 200 or response.geturl() != ENDPOINT:
                raise RenewalError("Unexpected Google OAuth response")
            raw = response.read(16385)
            if len(raw) > 16384:
                raise RenewalError("Oversized Google OAuth response")
            result = json.loads(raw)
    except HTTPError as err:
        with err:
            try:
                reason = json.loads(err.read(4096)).get("error")
            except Exception:
                reason = None
        if reason == "invalid_grant":
            raise RenewalError("Google grant rejected. Reconcile consent before reauthorization") from None
        if reason == "invalid_client":
            raise RenewalError("Google client rejected. Verify sealed client pairing") from None
        raise RenewalError("Google OAuth HTTP failure. Reconcile before retry") from None
    except RenewalError:
        raise
    except Exception:
        raise RenewalError("Google exchange outcome uncertain. Reconcile before retry") from None
    if not isinstance(result, dict) or "refresh_token" in result or "error" in result:
        raise RenewalError("Unexpected OAuth grant response. Reconcile secret custody")
    if result.get("scope") != SCOPE:
        raise RenewalError("Expected only the Google Drive file scope")
    token, ttl = result.get("access_token"), result.get("expires_in")
    if (result.get("token_type") != "Bearer" or type(ttl) is not int or not 120 <= ttl <= 3600
            or not isinstance(token, str) or not token or not token.isascii()
            or not token.isprintable() or " " in token):
        raise RenewalError("Unusable Google access token or lifetime")
    return token, ttl
