"""Probe native session restart without starting a model turn or changing user config."""
import json
import os
import select
import subprocess
import tempfile
import time
from pathlib import Path


def main():
    evidence = {"schema": "comind.ncap.native-codex-probe.v1", "model_turns_requested": 0}
    with tempfile.TemporaryDirectory(prefix="comind-codex-probe-") as root:
        home = Path(root, "home")
        home.mkdir()
        env = dict(os.environ, CODEX_HOME=str(home))
        evidence["version"] = subprocess.check_output(["codex", "--version"], text=True).strip()
        active = []

        def server():
            stderr = open(Path(root, f"stderr-{len(active)}"), "w")
            p = subprocess.Popen(["codex", "app-server", "--stdio", "-c", "analytics.enabled=false"],
                                 env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr)
            active.append((p, stderr))
            rpc(p, 1, "initialize", {"clientInfo": {"name": "comind_native_probe", "version": "1.0"},
                                     "capabilities": {"experimentalApi": True}})
            return p

        def rpc(p, ident, method, params):
            p.stdin.write((json.dumps(dict(id=ident, method=method, params=params)) + "\n").encode())
            p.stdin.flush()
            deadline = time.monotonic() + 20
            while time.monotonic() < deadline:
                if select.select([p.stdout], [], [], 0.5)[0]:
                    line = p.stdout.readline()
                    if not line:
                        raise RuntimeError("app-server closed before response")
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
            start = rpc(p, 2, "thread/start", {"cwd": root, "sandbox": "read-only",
                         "approvalPolicy": "untrusted", "approvalsReviewer": "user", "ephemeral": False})
            evidence["start"] = {k: start.get(k) for k in ("approvalPolicy", "approvalsReviewer", "sandbox", "cwd")}
            ident = start["thread"]["id"]
            stop(p)
            p = server()
            resumed = rpc(p, 3, "thread/resume", {"threadId": ident})
            evidence["same_thread"] = resumed["thread"]["id"] == ident
            fields = ("approvalPolicy", "approvalsReviewer", "sandbox", "cwd")
            evidence["settings_preserved"] = all(k in start and k in resumed and start[k] == resumed[k] for k in fields)
            evidence["status"] = "passed" if evidence["same_thread"] and evidence["settings_preserved"] else "failed"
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
