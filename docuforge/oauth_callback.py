"""One-time DocuForge Test Google OAuth enrollment behind private HTTPS ingress."""
import argparse
from base64 import b64decode, b64encode, urlsafe_b64encode
from contextlib import closing
from hashlib import sha256
from hmac import compare_digest
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import re
from secrets import token_urlsafe
import sqlite3
import time
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, build_opener
from wsgiref.simple_server import WSGIRequestHandler, make_server

from drive import NoRedirect
from google_renewal import ENDPOINT, SCOPE
from state_archive import _private_directory, _regular_private_file

START = "/oauth/google/start"
CALLBACK = "/oauth/google/callback"
COOKIE = "__Host-dfg-oauth"
TTL = 600
GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth"
SECRET_MANAGER = "https://secretmanager.googleapis.com/v1/"


def digest(value):
    return sha256(value.encode()).hexdigest()


def request_json(url, data, headers):
    with build_opener(NoRedirect()).open(Request(url, data=data, headers=headers),
                                         timeout=15) as response:
        body = response.read(16385)
        if response.geturl() != url or len(body) > 16384:
            raise ValueError("Unexpected provider response")
        return json.loads(body)


class Enrollment:
    def __init__(self, origin, root, client_id, client_secret, operator_password,
                 secret_resource, sink_token, clock=time.time):
        url = urlsplit(origin)
        if (url.scheme != "https" or not url.hostname or url.username or url.password
                or url.path or url.query or url.fragment or origin != f"https://{url.netloc}"):
            raise ValueError("Use the exact protected HTTPS origin")
        if (not client_id.endswith(".apps.googleusercontent.com")
                or not client_secret or len(operator_password) < 32 or not sink_token
                or not re.fullmatch(r"projects/[0-9]+/secrets/[a-zA-Z0-9_-]+",
                                    secret_resource)):
            raise ValueError("Missing isolated enrollment configuration")
        if not root.is_absolute():
            raise ValueError("Private absolute state directory required")
        _private_directory(root)
        self.db = root / "oauth_enrollment.sqlite3"
        try:
            os.close(os.open(self.db, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
        except FileExistsError:
            pass
        _regular_private_file(self.db)
        self.origin, self.client_id, self.client_secret = origin, client_id, client_secret
        self.password = operator_password.encode()
        self.secret_resource, self.sink_token, self.clock = secret_resource, sink_token, clock
        with closing(self.connection()) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS enrollment (
                slot INTEGER PRIMARY KEY CHECK(slot=1), state TEXT, browser TEXT,
                verifier TEXT, expires INTEGER, status TEXT, receipt TEXT)""")

    def connection(self):
        _regular_private_file(self.db)
        db = sqlite3.connect(self.db, timeout=5)
        db.execute("PRAGMA synchronous=FULL")
        return db

    def authenticated(self, value):
        try:
            prefix, encoded = value.split(" ", 1)
            name, password = b64decode(encoded, validate=True).split(b":", 1)
        except ValueError:
            return False
        return prefix == "Basic" and name == b"operator" and compare_digest(password, self.password)

    def start(self):
        state, browser, verifier = (token_urlsafe(32) for _ in range(3))
        with closing(self.connection()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT status,expires FROM enrollment").fetchone()
            if row and (row[0] in ("exchanging", "stored") or
                        (row[0] == "pending" and row[1] > self.clock())):
                return "409 Conflict", "An enrollment already exists. Reconcile its status.", []
            db.execute("INSERT OR REPLACE INTO enrollment VALUES (1,?,?,?,?,?,NULL)",
                       (digest(state), digest(browser), verifier, int(self.clock()) + TTL, "pending"))
        query = urlencode(dict(client_id=self.client_id, redirect_uri=self.origin + CALLBACK,
                               response_type="code", scope=SCOPE, state=state, access_type="offline",
                               prompt="consent", code_challenge_method="S256", code_challenge=
                               urlsafe_b64encode(sha256(verifier.encode()).digest()).decode().rstrip("=")))
        return "303 See Other", "", [("Location", GOOGLE + "?" + query),
            ("Set-Cookie", f"{COOKIE}={browser}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age={TTL}")]

    def callback(self, env):
        cookie = SimpleCookie(env.get("HTTP_COOKIE", ""))
        browser = cookie.get(COOKIE)
        query = env.get("QUERY_STRING", "")
        if len(query) > 8192:
            return "400 Bad Request", "Invalid enrollment.", []
        args = parse_qs(query, max_num_fields=12, keep_blank_values=True)
        states, codes, errors = (args.get(k, []) for k in ("state", "code", "error"))
        if (not browser or len(states) != 1 or not states[0]
                or not ((len(codes) == 1 and bool(codes[0]) and not errors)
                        or (len(errors) == 1 and bool(errors[0]) and not codes))):
            return "400 Bad Request", "Invalid enrollment.", []
        with closing(self.connection()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT state,browser,verifier,expires,status FROM enrollment").fetchone()
            if (not row or row[4] != "pending" or row[3] <= self.clock()
                    or not compare_digest(row[0], digest(states[0]))
                    or not compare_digest(row[1], digest(browser.value))):
                return "400 Bad Request", "Invalid or expired enrollment.", []
            db.execute("UPDATE enrollment SET verifier=NULL,status=?",
                       ("denied" if errors else "exchanging",))
        clear = [("Set-Cookie", f"{COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0")]
        if errors:
            return "403 Forbidden", "Google consent was declined.", clear
        try:
            result = request_json(ENDPOINT, urlencode(dict(code=codes[0], code_verifier=row[2],
                client_id=self.client_id, client_secret=self.client_secret,
                grant_type="authorization_code", redirect_uri=self.origin + CALLBACK)).encode(),
                {"Content-Type": "application/x-www-form-urlencoded"})
            refresh = result.get("refresh_token")
            if (result.get("scope") != SCOPE or not isinstance(refresh, str) or not refresh
                    or not refresh.isascii() or not refresh.isprintable() or " " in refresh):
                raise ValueError("Unusable offline grant")
            stored = request_json(SECRET_MANAGER + self.secret_resource + ":addVersion",
                json.dumps({"payload": {"data": b64encode(refresh.encode()).decode()}}).encode(),
                {"Content-Type": "application/json", "Authorization": "Bearer " + self.sink_token})
            receipt = stored.get("name")
            if not isinstance(receipt, str) or not re.fullmatch(
                    re.escape(self.secret_resource) + r"/versions/[0-9]+", receipt):
                raise ValueError("Unconfirmed secret custody")
            with closing(self.connection()) as db, db:
                db.execute("UPDATE enrollment SET status='stored',receipt=?", (receipt,))
        except Exception:
            return "502 Bad Gateway", "Enrollment needs reconciliation before retry.", clear
        return "200 OK", "Google grant stored. The Test worker must verify renewal.", clear

    def __call__(self, env, respond):
        try:
            path, method = env.get("PATH_INFO"), env.get("REQUEST_METHOD")
            if path == START and not self.authenticated(env.get("HTTP_AUTHORIZATION", "")):
                status, body, headers = "401 Unauthorized", "Operator authentication required.", [
                    ("WWW-Authenticate", 'Basic realm="DocuForge Test enrollment"')]
            elif path == START and method == "GET":
                status, body, headers = "200 OK", (
                    '<form method="post"><button>Authorize DocuForge Test with Google</button></form>'), []
            elif path == START and method == "POST" and env.get("HTTP_ORIGIN") == self.origin:
                status, body, headers = self.start()
            elif path == CALLBACK and method == "GET":
                status, body, headers = self.callback(env)
            else:
                status, body, headers = "404 Not Found", "Unavailable.", []
        except Exception:
            status, body, headers = "400 Bad Request", "Enrollment request could not be processed.", []
        respond(status, headers + [("Content-Type", "text/html; charset=utf-8"),
            ("Cache-Control", "no-store"), ("Referrer-Policy", "no-referrer"),
            ("X-Content-Type-Options", "nosniff"),
            ("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; form-action 'self' https://accounts.google.com")])
        return [body.encode()]


class QuietHandler(WSGIRequestHandler):
    def log_message(self, *args):
        # OAuth codes can arrive in the request URL.
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    try:
        application = Enrollment(os.environ["DFG_OAUTH_ORIGIN"], Path(os.environ["DFG_STATE_DIR"]),
            os.environ["DFG_GOOGLE_CLIENT_ID"], os.environ.pop("DFG_GOOGLE_CLIENT_SECRET"),
            os.environ.pop("DFG_OAUTH_OPERATOR_PASSWORD"), os.environ["DFG_OAUTH_SECRET_RESOURCE"],
            os.environ.pop("DFG_OAUTH_SECRET_WRITER_TOKEN"))
        with make_server("127.0.0.1", int(os.environ.get("PORT", "8080")),
                         application, handler_class=QuietHandler) as server:
            server.serve_forever()
    except Exception:
        parser.exit(1, "Enrollment startup failed. Check isolated Test runtime bindings.\n")
