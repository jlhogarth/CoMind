"""Development/Test: native visible turn, real local model, restart and recall.
No credentials, no external inference, no repository writes.
"""
import json
import os
import select
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

MODEL = "qwen2.5:3b"


class App:
    def __init__(self, home, root):
        env = {k: os.environ[k] for k in ("PATH", "HOME", "LANG", "LC_ALL", "TMPDIR") if k in os.environ}
        env["CODEX_HOME"] = str(home)
        self.stderr_path = root / ("app-" + uuid.uuid4().hex + ".log")
        self.stderr = open(self.stderr_path, "wb")
        self.p = subprocess.Popen(["codex", "app-server", "--stdio"], env=env,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.stderr)
        self.buffer = b""
        self.events = []
        self.counter = 0
        try:
            self.rpc("initialize", {"clientInfo": {"name": "comind_test", "version": "1.0"},
                                   "capabilities": {"experimentalApi": True}})
            self.write({"method": "initialized", "params": {}})
        except Exception as exc:
            self.close()
            diagnostic = self.stderr_path.read_text(errors="replace").strip()[-1400:]
            # The process receives no credentials and only synthetic user input.
            raise RuntimeError(f"startup: {exc}; stderr: {diagnostic}") from exc

    def write(self, message):
        self.p.stdin.write((json.dumps(message) + "\n").encode())
        self.p.stdin.flush()

    def next(self, deadline):
        while time.monotonic() < deadline:
            if b"\n" in self.buffer:
                line, self.buffer = self.buffer.split(b"\n", 1)
                return json.loads(line)
            if select.select([self.p.stdout], [], [], .5)[0]:
                chunk = os.read(self.p.stdout.fileno(), 65536)
                if not chunk:
                    raise RuntimeError("app server ended")
                self.buffer += chunk
        raise TimeoutError("native app server response")

    def rpc(self, method, params):
        self.counter += 1
        ident = self.counter
        self.write({"id": ident, "method": method, "params": params})
        deadline = time.monotonic() + 30
        while True:
            msg = self.next(deadline)
            if msg.get("id") == ident and "method" not in msg:
                if "error" in msg:
                    raise RuntimeError(method + ": " + str(msg["error"].get("message", ""))[:250])
                return msg["result"]
            self.record(msg)

    def record(self, msg):
        if "id" in msg and "method" in msg:
            # No approvals, elevated tools, or unexpected server requests are allowed.
            self.write({"id": msg["id"], "error": {"code": -32601, "message": "Test denies server request"}})
            raise RuntimeError("unexpected server request: " + msg["method"])
        if msg.get("method") == "item/started" and msg.get("params", {}).get("item", {}).get("type") in {
                "commandExecution", "fileChange", "mcpToolCall", "dynamicToolCall", "webSearch"}:
            raise RuntimeError("unexpected tool execution in read-only recall probe")
        self.events.append(msg)

    def turn(self, ident, prompt):
        start = self.rpc("turn/start", {"threadId": ident, "input": [{"type": "text", "text": prompt}]})
        tid = start["turn"]["id"]
        deadline = time.monotonic() + 180
        while True:
            matches = [x for x in self.events if x.get("method") == "turn/completed"
                       and x.get("params", {}).get("turn", {}).get("id") == tid]
            if matches:
                if matches[-1]["params"]["turn"]["status"] != "completed":
                    raise RuntimeError("model turn not completed")
                items = [x["params"]["item"] for x in self.events
                         if x.get("method") == "item/completed"
                         and x.get("params", {}).get("turnId") == tid
                         and x.get("params", {}).get("item", {}).get("type") == "agentMessage"]
                text = "\n".join(i.get("text", "") for i in items)
                if not text.strip():
                    raise RuntimeError("no real model output")
                return text
            self.record(self.next(deadline))

    def close(self):
        if self.p.poll() is None:
            self.p.terminate()
            try:
                self.p.wait(5)
            except subprocess.TimeoutExpired:
                self.p.kill()
                self.p.wait(5)
        self.stderr.close()


def main():
    evidence = {"scope": "isolated_local_model_native_turn", "model": MODEL,
                "paid_model_turns": 0, "model_turns_completed": 0}
    instances = []
    with tempfile.TemporaryDirectory(prefix="ncap-live-test-") as tmp:
        root = Path(tmp)
        home = root / "codex-home"
        home.mkdir()
        (home / "config.toml").write_text('''
model = "qwen2.5:3b"
model_provider = "comind_local_probe"
model_context_window = 16384
approval_policy = "untrusted"
sandbox_mode = "read-only"
[analytics]
enabled = false
[model_providers.comind_local_probe]
name = "CoMind local Test only"
base_url = "http://127.0.0.1:11434/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
''')
        try:
            app = App(home, root)
            instances.append(app)
            start = app.rpc("thread/start", {"cwd": tmp, "sandbox": "read-only",
                "approvalPolicy": "untrusted", "ephemeral": False, "historyMode": "legacy"})
            ident = start["thread"]["id"]
            marker = "CM-" + uuid.uuid4().hex[:10].upper()
            # A real visible user turn, not raw injected context.
            first = app.turn(ident, "Remember this checkpoint code for a later turn: " + marker +
                ". Reply with exactly the checkpoint code. Do not call tools.")
            evidence["model_turns_completed"] += 1
            evidence["initial_model_output_verified"] = marker in first
            if not evidence["initial_model_output_verified"]:
                raise RuntimeError("first model response did not echo checkpoint")
            app.close()
            evidence["producer_process_stopped"] = app.p.poll() is not None
            resumed = App(home, root)
            instances.append(resumed)
            info = resumed.rpc("thread/resume", {"threadId": ident})
            evidence["same_thread"] = info["thread"]["id"] == ident
            history = resumed.rpc("thread/read", {"threadId": ident, "includeTurns": True})
            evidence["checkpoint_visible_through_thread_read"] = marker in json.dumps(history)
            answer = resumed.turn(ident, "What exact checkpoint code did I ask you to remember? "
                "Reply with the code only. Do not call tools.")
            evidence["model_turns_completed"] += 1
            evidence["checkpoint_recalled_by_new_model_turn"] = marker in answer
            checks = ("initial_model_output_verified", "producer_process_stopped", "same_thread",
                      "checkpoint_visible_through_thread_read", "checkpoint_recalled_by_new_model_turn")
            evidence["status"] = "passed" if all(evidence[k] for k in checks) else "failed"
        except Exception as exc:
            evidence.update(status="blocked", error=str(exc)[:1800])
        finally:
            for app in instances:
                app.close() if not app.stderr.closed else None
    print(json.dumps(evidence, sort_keys=True))
    return 0 if evidence["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
