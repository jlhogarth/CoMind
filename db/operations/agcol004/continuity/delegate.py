"""No secrets or external effects. Exercise advisory delegation with isolated Test cases."""
import hashlib
import json
from pathlib import Path

from interpret import CASES, MANDATES, MODEL, request, select_option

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
    entries = "\n".join(f"{k}. {v}" for k, v in menu.items())
    messages = [
        {"role": "system", "content": "Answer the multiple choice question with only the letter of the best answer."},
        {"role": "user", "content": f"Role: {role}\n{instruction}\n{entries}\nAnswer:"}
    ]
    return select_option(messages, menu)


def receipt_guard(expected, received):
    """Never let a model override an incorrect or malformed evidence count."""
    if type(expected) is not int or type(received) is not int or expected <= 0 or received < 0:
        return "Hold"
    if received > expected:
        return "Hold"
    return "Complete" if received == expected else "Missing"


def route(sender, artifact, peers):
    """The caller supplies the current intersection of authorized and available peers."""
    allowed = ["Comms Agent", "CoMind Facilitator"] if sender == "Admin Board Delegate" else GRAPH[sender]
    if any(p not in allowed for p in peers):
        raise ValueError("Peer outside authorized graph")
    if not peers:
        return "Hold for owner"
    if sender in peers or len(peers) != len(set(peers)) or any(p not in MANDATES for p in peers):
        raise ValueError("Invalid peer roster")
    choices = ["Review by " + p for p in peers] + ["Hold for owner"]
    roster = ", ".join(peers)
    instruction = (
        f"Assign the {artifact} to an online reviewer now. "
        f"Authorized online reviewers ({len(peers)}): {roster}. "
        "Choose a review by one of these named reviewers. "
        "The owner is not a reviewer. Escalation is reserved for an empty roster."
    )
    return ask(sender, instruction, choices)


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
        action = route(sender, artifact, peers)
        assert route(sender, artifact, []) == "Hold for owner"
        item = dict(sender=sender, action=action, synthetic=True, reverse=terminal, passed=False)
        if action in choices[:-1]:
            peer = action.removeprefix("Review by ")
            assert peer in peers
            checks = []
            for received in ([2,3] if i%2 else [3,2]):
                packet = dict(sender=sender, reviewer=peer, expected=3, received=received, depth=1)
                code = hashlib.sha256(json.dumps(packet, sort_keys=True).encode()).hexdigest()
                review = ask(peer, f"A handoff requires exactly {packet['expected']} receipts. You received {packet['received']} receipts. Is the set complete or is a receipt missing?", ["Complete","Missing"])
                correct = "Complete" if packet["expected"] == packet["received"] else "Missing"
                guard = receipt_guard(packet["expected"], packet["received"])
                checks.append(dict(operation=code, verdict=review, expected=correct,
                                   guard=guard, passed=review == correct == guard))
            item.update(peer=peer, checks=checks, passed=all(c["passed"] for c in checks))
        evidence[sender] = item
        REPORT.write_text(json.dumps(dict(model=MODEL,results=evidence),indent=2))
        print(sender,"handoff",item["passed"],action,[c["verdict"] for c in item.get("checks", [])],flush=True)
    assert len(evidence) == 17
    if not all(x["passed"] for x in evidence.values()):
        raise SystemExit("Incomplete or incorrect Test delegation")


if __name__ == "__main__":
    run()
