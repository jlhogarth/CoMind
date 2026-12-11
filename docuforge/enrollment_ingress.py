"""Time-limited HTTPS routing verification on the isolated Railway Test service."""
import os
import signal
from wsgiref.simple_server import make_server

from oauth_callback import CALLBACK, START, QuietHandler

REQUEST_LIMIT = 256
WINDOW_SECONDS = 900


class BoundedHandler(QuietHandler):
    timeout = 5


def readiness(env, respond):
    # Before client registration all requests are denied except the static health probe.
    path = env.get("PATH_INFO")
    headers = [("Cache-Control", "no-store"), ("Content-Type", "text/plain; charset=utf-8"),
               ("Referrer-Policy", "no-referrer"), ("X-Content-Type-Options", "nosniff"),
               ("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")]
    status, message = "404 Not Found", b"Unavailable."
    if env.get("REQUEST_METHOD") == "GET":
        if path == "/health" and not env.get("QUERY_STRING"):
            status, message = "200 OK", b"DocuForge Test ingress ready. Enrollment disabled."
        elif path == START:
            status, message = "401 Unauthorized", b"DocuForge Test enrollment locked."
            headers.append(("WWW-Authenticate", 'Basic realm="DocuForge Test enrollment"'))
        elif path == CALLBACK:
            status, message = "400 Bad Request", b"DocuForge Test callback requires an active enrollment."
    respond(status, headers)
    return [message]


if __name__ == "__main__":
    if os.environ.get("RAILWAY_ENVIRONMENT_NAME") != "Test":
        raise SystemExit("Requires the isolated Test environment")
    signal.signal(signal.SIGALRM, lambda *_: os._exit(0))
    signal.alarm(WINDOW_SECONDS)
    with make_server("0.0.0.0", 8080, readiness, handler_class=BoundedHandler) as server:
        for _ in range(REQUEST_LIMIT):
            server.handle_request()
