"""Two separate Actions jobs exercise the protected #646 Test resource."""
import argparse
import asyncio
import hashlib
import json
import logging
import os
import re
from datetime import timedelta

import httpx
from mcp import ClientSession, McpError
from mcp.client.streamable_http import streamable_http_client


RESOURCE = "https://xqpbvkoidkpdgjwzlpxh.supabase.co/functions/v1/outcomes-646/mcp"
REPO = "jlhogarth/CoMind"
PRS = [620, 628, 644]
PAUSE = "Hold for hosted Test readback"
RESUME = "Resume exact-head CI only"
TOOLS = {"delegate_chain", "steer", "status", "ready"}


def require(ok):
    if not ok:
        raise ValueError("Unexpected Test evidence")


async def identity(http, audience):
    url = httpx.URL(os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"])
    require(os.environ.get("GITHUB_ACTIONS") == "true" and
            os.environ.get("GITHUB_REPOSITORY") == REPO and
            url.scheme == "https" and url.host.endswith(".actions.githubusercontent.com")
            and not url.userinfo and not url.port and not url.fragment)
    response = await http.get(url.copy_set_param("audience", audience), headers={
        "Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]})
    response.raise_for_status()
    print("Received ephemeral Actions identity")
    return {"Authorization": "Bearer " + response.json()["value"]}


async def verify_denials(http):
    message = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
    for auth in ({}, await identity(http, RESOURCE + "/wrong-audience")):
        response = await http.post(RESOURCE, json=message, headers={
            "Accept": "application/json, text/event-stream", **auth})
        print("Negative access check HTTP", response.status_code)
        require(response.status_code == 401)
    print("Anonymous and wrong-audience requests both returned 401")


async def current_stack(http):
    # Restrict the ephemeral repository token to these three fixed GETs.
    token = os.environ["PR_READ_TOKEN"]
    require(bool(token.strip()))
    heads = []
    for pr in PRS:
        response = await http.get(f"https://api.github.com/repos/{REPO}/pulls/{pr}",
                                  headers={"Authorization": "Bearer " + token},
                                  follow_redirects=False)
        if response.status_code != 200:
            print(f"GitHub read #{pr} HTTP {response.status_code}")
            for key in ("x-ratelimit-remaining", "retry-after"):
                value = response.headers.get(key, "")
                if re.fullmatch(r"[0-9]{1,10}", value):
                    print(key, value)
        response.raise_for_status()
        require(response.status_code == 200)
        data = response.json()
        require(data["number"] == pr and data["state"] == "open")
        require(data["base"]["repo"]["full_name"] == data["head"]["repo"]["full_name"] == REPO)
        require(not heads or data["base"]["sha"] == heads[-1])
        require(re.fullmatch("[a-f0-9]{40}", data["head"]["sha"]))
        heads.append(data["head"]["sha"])
    print("Verified current GitHub PR stack")
    return {"prs": PRS, "shas": heads, "priority": 5}


def grant_denied(response):
    if response.status_code == 403:
        require(response.json() == {"error": "No current grant"})
        return True
    require(response.status_code == 200)
    return False


async def call(session, name, **arguments):
    result = await session.call_tool(name, arguments)
    require(not result.isError and len(result.content) == 1)
    return json.loads(result.content[0].text)


def check_identity(rows, stack):
    require([r["pr"] for r in rows] == PRS)
    require([r["sha"] for r in rows] == stack["shas"])
    require(all(r["priority"] == stack["priority"] for r in rows))


async def enroll(session, stack):
    # Exact replay returns the same assignments even if a prior response was lost.
    rows = await call(session, "delegate_chain", **stack)
    check_identity(rows, stack)
    replay = await call(session, "delegate_chain", **stack)
    check_identity(replay, stack)
    require([r["revision"] for r in rows] == [r["revision"] for r in replay])
    root = replay[0]
    args = {"pr": PRS[0], "sha": stack["shas"][0], "priority": 5}
    if root["revision"] == 1:
        require(root["state"] == "ready" and root["attempts"] == 0)
        root = await call(session, "steer", **args, revision=1, paused=True, note=PAUSE)
    if root["revision"] == 2:
        require(root["state"] == "paused" and root["note"] == PAUSE)
        try:
            stale = await session.call_tool("steer", dict(args, revision=1, paused=False, note=RESUME))
        except McpError as exc:
            require("stale" in str(exc).lower())
        else:
            require(stale.isError and "stale" in stale.content[0].text.lower())
        require(await call(session, "ready", remaining_seconds=240) == [])
        held = await call(session, "status", pr=PRS[0])
        require(held == root and held["attempts"] == 0)
        print("Paused revision 2 held with no eligible work after stale correction")
        root = await call(session, "steer", **args, revision=2, paused=False, note=RESUME)
    require(root["revision"] == 3 and root["note"] == RESUME)
    require(root["state"] in {"ready", "reading", "waiting", "verified"})
    print("Confirmed replay-safe enrollment and resumed revision 3")


def audit(rows, stack):
    check_identity(rows, stack)
    for i, row in enumerate(rows):
        require(row["state"] == "verified" and row["attempts"] in ((1, 2) if i == 0 else (1,)))
        require(row["assignment_id"] == f"{REPO}/pull/{row['pr']}/exact-ci")
        receipt = row["receipt"]
        require((receipt["repository"], receipt["pr"], receipt["sha"]) == (REPO, row["pr"], row["sha"]))
        require(any(run["name"] == "CI" for run in receipt["runs"]))
        require(all(run["status"] == "completed" and run["conclusion"] == "success"
                    for run in receipt["runs"]))
        if not i:
            require(row["revision"] == 3 and row["note"] == RESUME and not row.get("handoff"))
            continue
        source = rows[i-1]
        handoff = row["handoff"]
        require(handoff["predecessor"] == source["pr"] and handoff["accepted_at"])
        require(handoff["source_revision"] == source["revision"] and receipt["base_sha"] == source["sha"])
        evidence = [source["assignment_id"], source["revision"], source["sha"], source["receipt"]]
        raw = json.dumps(evidence, separators=(",", ":"), sort_keys=True, ensure_ascii=False)
        require(handoff["digest"] == hashlib.sha256(raw.encode()).hexdigest())


async def verify(session, http):
    async with asyncio.timeout(165):
        while True:
            rows = [await call(session, "status", pr=pr) for pr in PRS]
            if all(r["state"] == "verified" for r in rows):
                break
            require(all(r["state"] in {"reading", "held", "waiting", "ready", "verified"} for r in rows))
            if rows[0]["state"] == "reading" and rows[0]["attempts"] == 1:
                print("Independent client observed durable claim on #620")
            await asyncio.sleep(5)
    stack = await current_stack(http)
    audit(rows, stack)
    require(await call(session, "ready", remaining_seconds=240) == [])
    require(await call(session, "delegate_chain", **stack) == rows)
    require(await call(session, "ready", remaining_seconds=240) == [])
    print("Verified two bound handoffs, no work after replay. Claim counts", [r["attempts"] for r in rows])
    for pr, sha in zip(PRS, stack["shas"]):
        print(f"Verified #{pr} {sha}")


async def run(mode):
    # Keep the Actions request credential and audience token in separate clients.
    options = {"follow_redirects": False, "trust_env": False, "timeout": 10}
    async with httpx.AsyncClient(**options) as http:
        if mode == "enroll":
            await verify_denials(http)
        headers = await identity(http, RESOURCE)
        message = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
        access = {**headers, "Accept": "application/json, text/event-stream"}
        for i in range(19):
            probe = await http.post(RESOURCE, json=message, headers=access)
            if i == 0 or probe.status_code != 403:
                print("Bound machine preflight HTTP", probe.status_code)
            if not grant_denied(probe):
                break
            await asyncio.sleep(5)
        require(probe.status_code == 200)
        async with httpx.AsyncClient(**options, headers=headers) as protected:
            async with streamable_http_client(RESOURCE, http_client=protected,
                                              terminate_on_close=False) as (reader, writer, _):
                async with ClientSession(reader, writer, read_timeout_seconds=timedelta(seconds=15)) as session:
                    await session.initialize()
                    tools = await session.list_tools()
                    require(not tools.nextCursor and {tool.name for tool in tools.tools} == TOOLS)
                    print("Verified protected Test tool surface")
                    if mode == "enroll":
                        await enroll(session, await current_stack(http))
                    else:
                        await verify(session, http)
        if mode == "verify":
            print("Waiting for operator-side grant shutdown")
            for _ in range(25):
                result = await http.post(RESOURCE, json=message, headers=access)
                if grant_denied(result):
                    print("Same signed client denied HTTP 403. Check operator shutdown against enrollment expiry")
                    return
                await asyncio.sleep(5)
            raise ValueError("No revocation observed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["enroll", "verify"])
    phase = parser.parse_args().mode
    # Never print HTTP errors, MCP server responses, opaque URLs or credentials.
    logging.disable(logging.CRITICAL)
    try:
        asyncio.run(asyncio.wait_for(run(phase), timeout=265))
    except Exception as exc:
        def report(error):
            for child in getattr(error, "exceptions", ()):
                report(child)
            if isinstance(error, httpx.HTTPStatusError):
                source = "GitHub" if error.request.url.host == "api.github.com" else "transport"
                print(source, "HTTP error", error.response.status_code)
            print("Error category", type(error).__name__)
        report(exc)
        raise SystemExit(f"Protected #646 {phase} failed. Reconcile Test state before retry.") from None
