"""Loopback origin for a protected Test GitHub workflow_run webhook."""
import argparse
import hashlib
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

from runtime import REPO, database, wake


def receive(db, key, signature, event, payload):
    expected = "sha256=" + hmac.new(key, payload, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise PermissionError("Signature mismatch")
    body = json.loads(payload)
    if event != "workflow_run" or body.get("action") != "completed":
        return 0
    if body["repository"]["full_name"] != REPO:
        return 0
    run = body["workflow_run"]
    if run["event"] != "pull_request" or run["head_repository"]["full_name"] != REPO:
        return 0
    count = 0
    for pr in run["pull_requests"]:
        match = db.execute("SELECT pr FROM assignments WHERE pr=? AND sha=? AND state IN ('waiting','reading')",
                           (pr["number"], run["head_sha"])).fetchone()
        if match:
            wake(db, match["pr"], run["head_sha"], f'workflow:{run["id"]}:{run["run_attempt"]}')
            count += 1
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--state", required=True)
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    key = os.environ["COMIND_TEST_WEBHOOK_SECRET"].encode()
    if len(key) < 32:
        raise SystemExit("A dedicated webhook secret of at least 32 bytes is required")
    db = database(args.state)

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path != "/events/github":
                return self.send_error(404)
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 1048576:
                    return self.send_error(413)
                self.connection.settimeout(5)
                receive(db, key, self.headers.get("X-Hub-Signature-256", ""),
                        self.headers.get("X-GitHub-Event", ""), self.rfile.read(length))
            except PermissionError:
                return self.send_error(403)
            except (ValueError, KeyError, TypeError, AttributeError, TimeoutError):
                return self.send_error(400)
            self.send_response(204)
            self.end_headers()

    HTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
