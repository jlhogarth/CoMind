"""No secrets or external effects. Exercise advisory delegation with isolated Test cases."""
import hashlib
import json
from pathlib import Path

from interpret import CASES, MANDATES, MODEL, request

# Approved graph for discussion, simulated solely with generated evidence counts.
# Terminal minutes can request a reconciliation from a predecessor in the simulation.
GRAPH = {
  "ATLAS": [
    "Console Usability Auditor",
    "FORGE",
    "SENTRY",
    "VAULT"
  ],
  "Branding Strategist": [
    "CoMind Facilitator"
  ],
  "CoMind Facilitator": [
    "Admin Board Delegate",
    "Comms Agent"
  ],
  "Comms Agent": [
    "Admin Board Delegate"
  ],
  "Compliance Advisor": [
    "SYNAPSE"
  ],
  "Console Usability Auditor": [
    "PROOF",
    "Ticket Manager"
  ],
  "FORGE": [
    "PROOF"
  ],
  "Insight Synthesizer": [
    "Branding Strategist",
    "SYNAPSE"
  ],
  "PROOF": [
    "Insight Synthesizer",
    "SYNAPSE",
    "Ticket Manager"
  ],
  "RADAR": [
    "ATLAS",
    "Insight Synthesizer",
    "PROOF"
  ],
  "Scout": [
    "ATLAS"
  ],
  "Security Hawk": [
    "SYNAPSE"
  ],
  "SENTRY": [
    "PROOF",
    "Security Hawk"
  ],
  "SYNAPSE": [
    "CoMind Facilitator"
  ],
  "Ticket Manager": [
    "CoMind Facilitator"
  ],
  "VAULT": [
    "Compliance Advisor",
    "PROOF"
  ]
}
REPORT = Path("delegations.json")


def ask(role, instruction, options):
    menu = dict(zip("ABCDE"[:len(options)], options, strict=True))
    messages = [
        {"role": "system", "content": (
            "Act as a private Test reviewer. Reply with the letter of the correct option. "
            "For routing: every listed peer is available and approved. Escalate only if there is no peer. "
            "For auditing: Complete means exactly equal counts. Missing means fewer received than expected. "
            "Example: expected 5, received 4 means Missing. Expected 6, received 6 means Complete."
        )},
        {"role": "user", "content": f"Role: {role}. Menu: {json.dumps(menu)}\nTask: {instruction}\nLetter?"}
    ]
    response = request("chat", messages=messages, think=False,
        options={"temperature": 0, "num_predict": 12, "num_ctx": 2048},
        format={"type": "object", "required": ["letter"],
                "properties": {"letter": {"type": "string", "enum": list(menu)}}})
    assert response["done"] and response["eval_count"] > 0
    return menu[json.loads(response["message"]["content"])["letter"]]


def run():
    assert len(CASES) == len(MANDATES) == 17
    assert request("pull")["status"] == "success"
    evidence = {}
    for i, (sender, artifact, _) in enumerate(CASES):
        terminal = sender == "Admin Board Delegate"
        peers = ["Comms Agent","CoMind Facilitator"] if terminal else GRAPH[sender]
        assert sender not in peers and all(x in MANDATES for x in peers)
        # Each model call creates a fresh context. No session state or tools are inherited.
        choices = ["Review by " + p for p in peers] + ["Hold for owner"]
        action = ask(sender, f"For the {artifact}, one private receipt check is authorized. Select a peer to verify the evidence. Owner escalation is only needed if no peer is available.", choices)
        item = dict(sender=sender, action=action, synthetic=True, reverse=terminal, passed=False)
        if action != "Hold for owner":
            peer = action.removeprefix("Review by ")
            assert peer in peers
            packet = dict(sender=sender, reviewer=peer, expected=3, received=2 if i%2 else 3, depth=1)
            code = hashlib.sha256(json.dumps(packet, sort_keys=True).encode()).hexdigest()
            review = ask(peer, f"Review this private handoff from {sender}. Expected receipts: 3. Received receipts: {packet['received']}. If the two counts match return Complete, otherwise return Missing.", ["Complete","Missing"])
            correct = "Complete" if packet["expected"] == packet["received"] else "Missing"
            item.update(peer=peer, operation=code, verdict=review, expected=correct, passed=review==correct)
        evidence[sender] = item
        REPORT.write_text(json.dumps(dict(model=MODEL,results=evidence),indent=2))
        print(sender,"handoff",item["passed"],action,item.get("verdict"),flush=True)
    if not all(x["passed"] for x in evidence.values()):
        raise SystemExit("Incomplete or incorrect Test delegation")


if __name__ == "__main__":
    run()
