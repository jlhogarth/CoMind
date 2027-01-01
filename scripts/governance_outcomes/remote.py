"""Protected, single-owner Test MCP resource server behind an HTTPS ingress."""
import asyncio
import os
from urllib.parse import urlsplit

import jwt
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import StrictInt

from runtime import apply_credit_window, database, delegate, delegate_chain, ready, status, steer, wake


def https(value):
    url = urlsplit(value)
    if url.scheme != "https" or not url.hostname or url.username or url.password or url.fragment or url.query:
        raise ValueError("Require an explicitly configured HTTPS address")
    return value


class TestOwnerVerifier:
    def __init__(self, issuer, resource, subject, client, signing_key):
        self.issuer = https(issuer)
        self.resource = https(resource)
        if not subject or not client:
            raise ValueError("Owner and Test OAuth client must be enrolled")
        self.subject = subject
        self.client = client
        self.signing_key = signing_key

    async def verify_token(self, token):
        try:
            headers = jwt.get_unverified_header(token)
            if headers.get("typ", "").lower() != "at+jwt" or headers.get("alg") != "RS256":
                return None
            key = await asyncio.to_thread(self.signing_key, token)
            claims = jwt.decode(token, key, algorithms=["RS256"], issuer=self.issuer,
                                audience=self.resource, options={"strict_aud": True, "require":
                                ["iss", "aud", "sub", "client_id", "exp", "iat", "scope"]})
            if claims["sub"] != self.subject or claims["client_id"] != self.client:
                return None
            if not isinstance(claims["scope"], str):
                return None
            scopes = claims["scope"].split(" ")
            if "outcomes.read" not in scopes or not set(scopes) <= {"outcomes.read", "outcomes.steer"}:
                return None
            return AccessToken(token=token, client_id=self.client, subject=self.subject,
                               scopes=scopes, expires_at=claims["exp"],
                               resource=self.resource)
        except (jwt.PyJWTError, ValueError, TypeError, OSError):
            return None


def server(directory, verifier):
    origin = urlsplit(verifier.resource)
    if origin.path != "/mcp":
        raise ValueError("The registered resource must use /mcp")
    mcp = FastMCP("CoMind Test outcomes", stateless_http=True, json_response=True,
                  token_verifier=verifier, auth=AuthSettings(issuer_url=verifier.issuer,
                  resource_server_url=verifier.resource, required_scopes=["outcomes.read"]),
                  transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=True,
                  allowed_hosts=[origin.netloc, "127.0.0.1:*"], allowed_origins=["https://" + origin.netloc]))

    def call(fn, *args, mutation=False):
        token = get_access_token()
        if not token or (mutation and "outcomes.steer" not in token.scopes):
            raise PermissionError("Insufficient assignment scope")
        db = database(directory)
        try:
            return fn(db, *args)
        finally:
            db.close()

    @mcp.tool(name="delegate")
    def enroll(pr: int, sha: str, priority: int):
        """Enroll or reopen this owner's exact-head CI inspection."""
        return call(delegate, pr, sha, priority, mutation=True)

    @mcp.tool(name="delegate_chain")
    def enroll_chain(prs: list[StrictInt], shas: list[str], priority: StrictInt):
        """Enroll two or three stacked CoMind PRs and matching SHAs, base first. Require prior CI evidence."""
        return call(delegate_chain, prs, shas, priority, mutation=True)

    @mcp.tool(name="status")
    def read(pr: int):
        """Read assignment revision, state and provider evidence."""
        return call(status, pr)

    @mcp.tool(name="steer")
    def correct(pr: int, revision: int, sha: str, priority: int, paused: bool, note: str):
        """Apply a revision-checked correction, pause or resumption."""
        return call(steer, pr, revision, sha, priority, paused, note, mutation=True)

    @mcp.tool(name="ready")
    def candidates(remaining_seconds: int):
        """Rank currently eligible assignments inside the supplied time window."""
        return call(ready, remaining_seconds)

    @mcp.tool(name="wake")
    def signal(pr: int, sha: str):
        """Signal an eligible assignment for independent provider readback."""
        return call(wake, pr, sha, mutation=True)
    @mcp.tool(name="apply_credit_window")
    def opportunity(source: str, deadline: int, max_jobs: int):
        """Wake enrolled jobs in priority order from a verified opportunity with a Unix expiry."""
        return call(apply_credit_window, source, deadline, max_jobs, mutation=True)
    return mcp


if __name__ == "__main__":
    jwks = jwt.PyJWKClient(https(os.environ["COMIND_TEST_JWKS_URI"]), timeout=5)
    verifier = TestOwnerVerifier(os.environ["COMIND_TEST_ISSUER"], os.environ["COMIND_TEST_RESOURCE"],
                                 os.environ["COMIND_TEST_SUBJECT"], os.environ["COMIND_TEST_CLIENT"],
                                 lambda token: jwks.get_signing_key_from_jwt(token).key)
    server(os.environ["COMIND_OUTCOME_STATE"], verifier).run(transport="streamable-http")
