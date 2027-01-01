"""Run the private stdio MCP adapter or the scoped, read-only Test worker."""
import argparse
import json
import sys
import time

from runtime import apply_credit_window, database, delegate, delegate_chain, ready, status, steer, tick, wake

INT = {"type": "integer"}
STR = {"type": "string"}
KINDS = {"integer": int, "string": str, "boolean": bool, "array": list}
TOOLS = {
    "apply_credit_window": (apply_credit_window, "Apply a verified opportunity to enrolled read-only work.",
                            {"source": STR, "deadline": INT, "max_jobs": INT}),
    "delegate": (delegate, "Enroll or reopen exact-head CI inspection for a CoMind PR.",
                 {"pr": INT, "sha": STR, "priority": INT}),
    "delegate_chain": (delegate_chain, "Enroll two or three stacked CoMind PRs and matching SHAs, base first. "
                       "Each successor requires its predecessor's verified evidence.",
                       {"prs": {"type": "array", "items": INT},
                        "shas": {"type": "array", "items": STR}, "priority": INT}),
    "status": (status, "Read the assignment and its last provider receipt.", {"pr": INT}),
    "steer": (steer, "Correct revision, change priority, pause or resume using compare-and-set.",
              {"pr": INT, "revision": INT, "sha": STR, "priority": INT,
               "paused": {"type": "boolean"}, "note": STR}),
    "wake": (wake, "Wake a waiting inspection for a matching PR head.", {"pr": INT, "sha": STR}),
    "ready": (ready, "List eligible included-compute inspections within a remaining time window.",
              {"remaining_seconds": INT}),
}


def serve(db):
    for line in sys.stdin:
        request = {}
        try:
            request = json.loads(line)
            if not isinstance(request, dict):
                request = {}
                raise ValueError("Expected JSON-RPC object")
            if "id" not in request:
                continue
            method = request.get("method")
            if method == "initialize":
                result = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}},
                          "serverInfo": {"name": "comind-test-outcomes", "version": "1.0"}}
            elif method == "tools/list":
                result = {"tools": [{"name": name, "description": desc, "inputSchema":
                          {"type": "object", "properties": props, "required": list(props),
                           "additionalProperties": False}} for name, (_, desc, props) in TOOLS.items()]}
            elif method == "tools/call":
                params = request["params"]
                func, _, props = TOOLS[params["name"]]
                args = params["arguments"]
                if not isinstance(args, dict) or set(args) != set(props):
                    raise ValueError("Invalid tool arguments")
                for key, schema in props.items():
                    if type(args[key]) is not KINDS[schema["type"]]:
                        raise ValueError("Invalid type for " + key)
                    if schema["type"] == "array" and any(
                            type(item) is not KINDS[schema["items"]["type"]] for item in args[key]):
                        raise ValueError("Invalid item type for " + key)
                value = func(db, **args)
                result = {"content": [{"type": "text", "text": json.dumps(value)}]}
            elif method == "ping":
                result = {}
            else:
                raise ValueError("Unknown method")
            response = {"result": result}
        except (TypeError, ValueError, KeyError) as error:
            response = {"error": {"code": -32602, "message": str(error)}}
        print(json.dumps({"jsonrpc": "2.0", "id": request.get("id"), **response}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["mcp", "worker", "once"])
    parser.add_argument("--state", required=True)
    args = parser.parse_args()
    db = database(args.state)
    if args.mode == "mcp":
        serve(db)
    elif args.mode == "once":
        print(json.dumps(tick(db)))
    else:
        while True:
            if tick(db) is None:
                time.sleep(2)
