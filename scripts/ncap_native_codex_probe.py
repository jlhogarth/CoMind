"""Probe native session restart without starting a model turn or changing user config."""
import json
import hashlib
import argparse
import os
import select
import subprocess
import tempfile
import time
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--history-mode", choices=("paginated", "legacy"), default="paginated")
    mode = parser.parse_args().history_mode
    evidence = {"schema": "comind.ncap.native-codex-probe.v2", "model_turns_requested": 0,
                "stage": "startup", "scope": "native_checkpoint_persistence", "history_mode": mode}
    with tempfile.TemporaryDirectory(prefix="comind-codex-probe-") as root:
        home = Path(root, "home")
        home.mkdir()
        env = {k: os.environ[k] for k in ("PATH", "HOME", "LANG", "LC_ALL", "TMPDIR") if k in os.environ}
        env["CODEX_HOME"] = str(home)
        evidence["version"] = subprocess.check_output(["codex", "--version"], text=True).strip()
        active = []
        buffers = {}

        def server():
            stderr = open(Path(root, f"stderr-{len(active)}"), "w")
            p = subprocess.Popen(["codex", "app-server", "--stdio", "-c", "analytics.enabled=false"],
                                 env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr)
            active.append((p, stderr))
            buffers[p.pid] = b""
            rpc(p, 1, "initialize", {"clientInfo": {"name": "comind_native_probe", "version": "1.0"},
                                     "capabilities": {"experimentalApi": True}})
            p.stdin.write(b'{"method":"initialized","params":{}}\n')
            p.stdin.flush()
            return p

        def rpc(p, ident, method, params):
            p.stdin.write((json.dumps(dict(id=ident, method=method, params=params)) + "\n").encode())
            p.stdin.flush()
            deadline = time.monotonic() + 20
            while time.monotonic() < deadline:
                if b"\n" not in buffers[p.pid] and select.select([p.stdout], [], [], 0.5)[0]:
                    chunk = os.read(p.stdout.fileno(), 65536)
                    if not chunk:
                        raise RuntimeError("app-server closed before response")
                    buffers[p.pid] += chunk
                while b"\n" in buffers[p.pid]:
                    line, buffers[p.pid] = buffers[p.pid].split(b"\n", 1)
                    msg = json.loads(line)
                    if msg.get("id") == ident:
                        if "error" in msg:
                            raise RuntimeError(json.dumps(msg["error"]))
                        return msg["result"]
            raise TimeoutError(method)

        def stop(p):
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait(timeout=5)

        try:
            p = server()
            evidence["stage"] = "thread_start"
            start = rpc(p, 2, "thread/start", {"cwd": root, "sandbox": "read-only",
                         "approvalPolicy": "untrusted", "approvalsReviewer": "user", "ephemeral": False,
                         "historyMode": mode})
            evidence["start"] = {k: start.get(k) for k in ("approvalPolicy", "approvalsReviewer", "sandbox", "cwd")}
            ident = start["thread"]["id"]
            evidence["stage"] = "checkpoint_write"
            marker = "NCAP-600-ISOLATED-CHECKPOINT:" + ident
            rpc(p, 3, "thread/inject_items", {"threadId": ident, "items": [
                {"type": "message", "role": "user", "content": [
                    {"type": "input_text", "text": marker}]}]})
            deadline = time.monotonic() + 5
            saved = []
            while time.monotonic() < deadline:
                saved = [f for f in home.rglob("*.jsonl") if marker in f.read_text()]
                if saved:
                    break
                time.sleep(0.05)
            if len(saved) != 1:
                raise RuntimeError("checkpoint not independently found in exactly one durable rollout")
            evidence["checkpoint_on_disk"] = True
            evidence["checkpoint_sha256"] = hashlib.sha256(saved[0].read_bytes()).hexdigest()
            stop(p)
            evidence["producer_process_stopped"] = p.poll() is not None
            p = server()
            evidence["stage"] = "thread_resume"
            resumed = rpc(p, 4, "thread/resume", {"threadId": ident})
            evidence["same_thread"] = resumed["thread"]["id"] == ident
            fields = ("approvalPolicy", "approvalsReviewer", "sandbox", "cwd")
            evidence["settings_preserved"] = all(k in start and k in resumed and start[k] == resumed[k] for k in fields)
            evidence["stage"] = "checkpoint_readback"
            if mode == "legacy":
                page = rpc(p, 5, "thread/read", {"threadId": ident, "includeTurns": True})
            else:
                page = rpc(p, 5, "thread/items/list", {"threadId": ident})
            evidence["checkpoint_visible_in_items_view"] = marker in json.dumps(page)
            evidence["checkpoint_retained_after_restart"] = marker in saved[0].read_text()
            # Raw injected context need not be a visible turn item. Ask a fresh
            # native consumer to fork the resumed history, then read its rollout.
            forked = rpc(p, 6, "thread/fork", {"threadId": ident, "excludeTurns": True})
            fork_id = forked["thread"]["id"]
            evidence["independent_fork_identity"] = fork_id != ident
            rpc(p, 7, "thread/inject_items", {"threadId": fork_id, "items": [
                {"type": "message", "role": "user", "content": [
                    {"type": "input_text", "text": "NCAP-600-CONSUMER-FLUSH:" + fork_id}]}]})
            deadline = time.monotonic() + 5
            copies = []
            while time.monotonic() < deadline:
                copies = [f for f in home.rglob("*.jsonl")
                          if fork_id in f.name and marker in f.read_text()]
                if copies:
                    break
                time.sleep(0.05)
            evidence["checkpoint_fork_readback"] = len(copies) == 1
            evidence["status"] = "passed" if all(evidence[k] for k in (
                "same_thread", "settings_preserved", "checkpoint_retained_after_restart",
                "checkpoint_fork_readback", "independent_fork_identity", "producer_process_stopped")) else "failed"
        except Exception as exc:
            evidence.update(status="blocked", error=str(exc))
        finally:
            for p, stderr in active:
                if p.poll() is None:
                    stop(p)
                stderr.close()
    print(json.dumps(evidence, sort_keys=True))
    return 0 if evidence.get("status") == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
