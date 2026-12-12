"""Exercise the local MCP transport against an isolated synthetic owner journal."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class ChainStdioTests(unittest.TestCase):
    def setUp(self):
        state = tempfile.TemporaryDirectory()
        self.addCleanup(state.cleanup)
        self.command = [sys.executable, str(Path(__file__).with_name("owner.py")),
                        "mcp", "--state", state.name]
        self.chain = {"prs": [7, 3], "shas": ["a" * 40, "b" * 40], "priority": 4}

    def request(self, method, **params):
        request = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        process = subprocess.run(self.command, input=json.dumps(request) + "\n",
                                 text=True, capture_output=True, timeout=10, check=True)
        return json.loads(process.stdout)

    def call(self, name, arguments):
        response = self.request("tools/call", name=name, arguments=arguments)
        self.assertIn("result", response)
        return json.loads(response["result"]["content"][0]["text"])

    def test_enrollment_replay_and_readback_across_processes(self):
        tools = self.request("tools/list")["result"]["tools"]
        schema = next(t["inputSchema"] for t in tools if t["name"] == "delegate_chain")
        self.assertEqual(schema["properties"]["prs"]["items"]["type"], "integer")
        self.assertEqual(schema["properties"]["shas"]["items"]["type"], "string")
        rows = self.call("delegate_chain", self.chain)
        self.assertEqual([row["pr"] for row in rows], self.chain["prs"])
        self.assertEqual([row["sha"] for row in rows], self.chain["shas"])
        self.assertEqual(self.call("delegate_chain", self.chain), rows)
        self.assertEqual(self.call("status", {"pr": 3}), rows[1])
        ready = self.call("ready", {"remaining_seconds": 240})
        self.assertEqual([row["pr"] for row in ready], [7])

    def test_malformed_or_conflicting_chain_does_not_add_assignments(self):
        for changes in ({"prs": [True, 3]}, {"shas": ["a" * 40]}, {"prs": "7,3"}):
            response = self.request("tools/call", name="delegate_chain", arguments=self.chain | changes)
            self.assertEqual(response["error"]["code"], -32602)
        self.assertEqual(self.call("ready", {"remaining_seconds": 240}), [])
        self.call("delegate_chain", self.chain)
        conflict = self.request("tools/call", name="delegate_chain",
                                arguments=self.chain | {"prs": [8, 3]})
        self.assertEqual(conflict["error"]["code"], -32602)
        absent = self.request("tools/call", name="status", arguments={"pr": 8})
        self.assertIn("error", absent)
