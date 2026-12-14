"""Run on the enrolled PR job only. Logs contain counts and a manifest, no evidence bodies."""
import concurrent.futures
import hashlib
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://sbgfuanxiqepcoboxzcl.supabase.co/functions/v1/agcol004-receipts"
MANIFEST = "9a37d980de154e11da3be6a733f9003017d33efc47606bbff085a407646121c2"


class Direct(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def send(url, bearer=None, body=None):
    headers = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}
    if bearer:
        headers["Authorization"] = "Bearer " + bearer
    req = urllib.request.Request(url, None if body is None else json.dumps(body).encode(), headers)
    try:
        with urllib.request.build_opener(Direct()).open(req, timeout=20) as res:
            return res.status, None if res.status == 202 else json.load(res)
    except urllib.error.HTTPError as exc:
        return exc.code, None


def token():
    url = os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"] + "&audience=" + urllib.parse.quote(BASE, safe="")
    status, result = send(url, os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"])
    assert status == 200, status
    return result["value"]


def main():
    print("Revision", os.environ["GITHUB_SHA"])
    endpoint = BASE + "/mcp"
    init = dict(jsonrpc="2.0", method="initialize", id=1, params=dict(
        protocolVersion="2025-03-26", capabilities={}, clientInfo=dict(name="receipt-check", version="1")))
    assert send(endpoint, None, init)[0] == 401
    print("Anonymous access denied")
    bearer = token()
    for n in range(36):
        status, hello = send(endpoint, bearer, init)
        if status != 403:
            break
        if not n:
            print("Waiting for exact run admission")
        time.sleep(5)
    assert status == 200, status
    assert hello["result"]["protocolVersion"] == "2025-03-26"
    assert send(endpoint, bearer, dict(jsonrpc="2.0", method="notifications/initialized"))[0] == 202

    def rpc(i, method, **params):
        status, msg = send(endpoint, bearer, dict(jsonrpc="2.0", method=method, id=i, params=params))
        assert status == 200 and msg["id"] == i and msg["jsonrpc"] == "2.0", status
        return msg

    tools = rpc(2, "tools/list")["result"]["tools"]
    assert len(tools) == len({t["name"] for t in tools}) == 17
    assert rpc(3, "tools/call", name="not_enrolled", arguments={})["error"]["code"] == -32602
    assert rpc(4, "tools/call", name=tools[0]["name"], arguments={"other": True})["error"]["code"] == -32602

    def verify(pair):
        i, tool = pair
        name = tool["name"]
        assert re.fullmatch("receipt_[a-f0-9]{32}", name)
        msg = rpc(10+i, "tools/call", name=name, arguments={})
        row = json.loads(msg["result"]["content"][0]["text"])
        assert name == "receipt_" + row["task"].replace("-", "")
        assert re.fullmatch("[a-f0-9-]{36}", row["task"])
        url = BASE + "/test/" + row["task"]
        assert send(url, bearer) == (200, row)
        if not i:
            assert send(url)[0] == 401
        return row["task"] + "/" + row["digest"]

    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        values = sorted(pool.map(verify, enumerate(tools)))
    digest = hashlib.sha256(",".join(values).encode()).hexdigest()
    assert digest == MANIFEST
    print("17 hosted GET and MCP matches. Manifest", digest)
    print("Anonymous, unlisted tool and argument denial passed")


if __name__ == "__main__":
    main()
