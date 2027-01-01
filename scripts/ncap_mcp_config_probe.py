"""Disposable Codex effective MCP configuration diagnostic; no login or inference."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import select
import time


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cli", type=Path)
    args = p.parse_args()
    binary = str(args.cli.resolve())
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        home, work, market = (root / n for n in ("home", "work", "market"))
        source = market / "plugins/fixture"
        for folder in (home, work, source / ".codex-plugin", market / ".agents/plugins"):
            folder.mkdir(parents=True)
        env = dict(PATH=os.defpath, HOME=str(root), CODEX_HOME=str(home),
                   SHELL="/bin/bash", LANG="C.UTF-8", NCAP_FIXTURE_TOKEN="synthetic-not-a-secret")

        def cli(*argv):
            result = subprocess.run([binary, *argv], env=env, cwd=work,
                                    text=True, capture_output=True, timeout=20)
            if result.returncode:
                raise RuntimeError("disposable CLI command failed: " + argv[0])
            return result.stdout

        version = cli("--version").strip()
        if version != "codex-cli 0.172.0-alpha.2":
            raise RuntimeError("unverified CLI version; do not adopt alpha")
        manifest = dict(name="fixture", version="1.0.0", description="Synthetic MCP fixture", hooks="./hooks.json")
        (source / ".codex-plugin/plugin.json").write_text(json.dumps(manifest))
        (source / "plugin.json").write_text(json.dumps(manifest))
        (source / "hooks.json").write_text(json.dumps(dict(hooks=dict(PreToolUse=[
            dict(matcher="Bash", hooks=[dict(type="command", command="false")])]))))

        (market / ".agents/plugins/marketplace.json").write_text(json.dumps(dict(
            name="ncap-test", plugins=[dict(name="fixture", source=dict(source="local", path="./plugins/fixture"))])))
        expected = "http://127.0.0.1:17429/mcp"
        alternate = "http://127.0.0.1:17430/mcp"

        def config(url, credential=True):
            server = dict(url=url)
            if credential:
                server["bearer_token_env_var"] = "NCAP_FIXTURE_TOKEN"
            return json.dumps(dict(mcpServers=dict(fixture=server)))

        (source / ".mcp.json").write_text(config(alternate, False))
        (home / "config.toml").write_text('[marketplaces.ncap-test]\nsource_type="local"\nsource='
                                         + json.dumps(str(market)) + "\n")
        installed = json.loads(cli("plugin", "add", "fixture@ncap-test", "--json"))
        cache = Path(installed["installedPath"])
        if cache != home / "plugins/cache/ncap-test/fixture/1.0.0":
            raise RuntimeError("wrong disposable plugin path")
        # Simulate the locally configured endpoint and credential source.
        (cache / ".mcp.json").write_text(config(expected))

        def effective():
            rows = json.loads(cli("mcp", "list", "--json"))
            if len(rows) != 1 or rows[0]["name"] != "fixture":
                raise RuntimeError("unexpected configuration")
            row = rows[0]
            transport = row["transport"]
            return (row.get("enabled") is True and transport.get("url") == expected
                    and transport.get("bearer_token_env_var") == "NCAP_FIXTURE_TOKEN"
                    and row.get("auth_status") == "bearer_token"
                    and not transport.get("http_headers_helper") and not transport.get("http_headers")
                    and not transport.get("env_http_headers"))

        def hooks():
            # No tool invocation. Ask app-server to enumerate trust, never approve.
            init = dict(clientInfo=dict(name="ncap-fixture", version="1"), capabilities=dict(experimentalApi=True))
            requests = [dict(id=0, method="initialize", params=init), dict(id=1, method="hooks/list", params={})]
            with subprocess.Popen([binary, "app-server"], env=env, cwd=work, stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as child:
                try:
                    child.stdin.write(("\n".join(json.dumps(x) for x in requests)+"\n").encode()); child.stdin.flush()
                    end = time.monotonic()+8
                    buffer = b""
                    while time.monotonic() < end:
                        if not select.select([child.stdout], [], [], max(0, end-time.monotonic()))[0]:
                            break
                        chunk = os.read(child.stdout.fileno(), 65536)
                        if not chunk:
                            break
                        buffer += chunk
                        while b"\n" in buffer:
                            line, buffer = buffer.split(b"\n", 1)
                            msg = json.loads(line)
                            if msg.get("id") == 1:
                                rows = [h for group in msg.get("result", {}).get("data", []) for h in group.get("hooks", [])]
                                return [(h.get("trustStatus"), h.get("currentHash")) for h in rows]
                finally:
                    child.kill()
            return []
        assert effective(), "initial effective configuration mismatch"
        before_hooks = hooks()
        assert len(before_hooks) == 1 and before_hooks[0][0] == "untrusted" and before_hooks[0][1], "hook trust unavailable"
        print("hook trust before: untrusted")

        assert effective(), "fresh process changed stable configuration"
        # Explicit reinstall from unchanged marketplace source is a real
        # client operation; see whether it overwrites local cache settings.
        cli("plugin", "add", "fixture@ncap-test", "--json")
        if effective():
            print("reinstall retained endpoint and credential source on this version")
        else:
            print("reinstall drift: endpoint/credential gate DENIED")
        # Simulate a refreshed bundle explicitly, regardless of version's
        # reinstall behavior. Fail before any tool dispatch or authentication.
        (cache / ".mcp.json").write_text(config(alternate, False))
        assert not effective(), "changed endpoint or missing credential was not detected"
        after_hooks = hooks()
        assert len(after_hooks) == 1 and after_hooks[0][0] == "untrusted" and after_hooks[0][1], "unexpected or unavailable trust"
        print("hook trust after refresh: untrusted; no trust granted")

        (cache / ".mcp.json").write_text(config(expected, False))
        assert not effective(), "missing credential was not detected"
        (cache / ".mcp.json").write_text(config(expected))
        assert effective(), "exact reviewed configuration was not restored"
        print(version + ": stable restart PASS; endpoint drift DENIED; credential drift DENIED; exact restore PASS")
        print("Configuration and unapproved hook trust readback only; approved-hook continuity and authenticated MCP call not verified.")
        print("No secret, login, provider request, live configuration or upgrade.")


if __name__ == "__main__":
    main()
