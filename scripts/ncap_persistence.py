"""NCAP #600. Compare native CLI modes on a synthetic loopback stream. No inference."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def check(ok, detail):
    if not ok:
        raise RuntimeError(detail)


def compare(cli, effort):
    calls = []
    partial = threading.Event()
    release = threading.Event()

    class Fixture(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            if self.path != "/v1/responses":
                self.send_error(404)
                return
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            content = json.dumps(body["input"])
            check(body["model"] == "gpt-6.3-astra", "model drift")
            calls.append(dict(effort=body["reasoning"].get("effort"),
                              persistent="<persistent_mode>" in content,
                              prior="NCAP_SETTLED_ONE" in content,
                              interrupted="NCAP_INPUT_TWO" in content,
                              draft="NCAP_PARTIAL_TWO" in content))
            index = len(calls)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()

            def send(kind, **fields):
                payload = json.dumps(dict(type=kind, **fields))
                self.wfile.write(f"event: {kind}\ndata: {payload}\n\n".encode())
                self.wfile.flush()

            response = dict(id=f"resp_synthetic_{index}")
            item = dict(type="message", id=f"msg_synthetic_{index}", role="assistant", content=[])
            send("response.created", response=response)
            send("response.output_item.added", output_index=0, item=item)
            if index == 2:
                send("response.output_text.delta", item_id=item["id"], output_index=0,
                     content_index=0, delta="NCAP_PARTIAL_TWO")
                partial.set()
                release.wait(25)
                return
            item.update(status="completed", content=[dict(type="output_text",
                        text="NCAP_SETTLED_ONE" if index == 1 else "NCAP_RECOVERED")])
            send("response.output_item.done", output_index=0, item=item)
            send("response.completed", response=dict(response, output=[item]))

    with tempfile.TemporaryDirectory() as root, ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        env = dict(PATH="/usr/bin:/bin", HOME=root, CODEX_HOME=root, SHELL="/bin/bash", LANG="C.UTF-8")
        Path(root, "config.toml").write_text(f'''project_doc_max_bytes=0
model_provider="fixture"
model="gpt-6.3-astra"
model_reasoning_effort="{effort}"
[model_providers.fixture]
name="Fixture"
wire_api="responses"
base_url="http://127.0.0.1:{server.server_port}/v1"
''')

        def run(prompt, thread=None, interrupt=False):
            args = [cli, "exec"] + (["resume"] if thread else [])
            args += ["--skip-git-repo-check", "--json"] + ([thread] if thread else []) + [prompt]
            with subprocess.Popen(args, cwd=root, env=env, stdin=subprocess.DEVNULL,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as proc:
                try:
                    if interrupt:
                        check(partial.wait(20) and proc.poll() is None, "missing interrupted stream")
                        proc.kill()
                    out, err = proc.communicate(timeout=25)
                finally:
                    if proc.poll() is None:
                        proc.kill()
                    if interrupt:
                        release.set()
            events = [json.loads(line) for line in out.splitlines()]
            check(proc.returncode == (-9 if interrupt else 0), err[-400:] + out[-350:])
            check(sum(e["type"] == "turn.completed" for e in events) == int(not interrupt), "turn count")
            current, = [e["thread_id"] for e in events if e["type"] == "thread.started"]
            check(not thread or current == thread, "thread changed")
            return current, events

        try:
            thread, _ = run("NCAP_INPUT_ONE")
            run("NCAP_INPUT_TWO", thread, True)
            _, events = run("NCAP_INPUT_THREE", thread)
        finally:
            server.shutdown()
        check(len(calls) == 3 and calls[-1]["prior"] and not calls[-1]["draft"], "history mismatch")
        check(calls[-1]["interrupted"], "interrupted user input missing")
        check(all(c["persistent"] == (effort == "persistent") for c in calls), "mode marker mismatch")
        check(json.dumps(events).count("NCAP_RECOVERED") == 1, "unexpected completion count")
        return dict(mode=effort, thread_hash=hashlib.sha256(thread.encode()).hexdigest(),
                    requests=calls, interrupted_exit=-9, same_thread=True, recovered_events=1)


if __name__ == "__main__":
    binary = Path(sys.argv[1]).resolve(strict=True)
    version = subprocess.check_output([binary, "--version"], text=True).strip()
    check(version == "codex-cli 0.177.3", "wrong CLI version")
    print(json.dumps(dict(version=version, scope="synthetic_loopback",
                          binary_sha256=hashlib.sha256(binary.read_bytes()).hexdigest(),
                          trials=[compare(binary, mode) for mode in ("high", "persistent")])))
