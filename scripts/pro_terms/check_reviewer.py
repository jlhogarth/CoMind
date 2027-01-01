"""Run the installed local model on synthetic policy changes on watch PRs."""
from watch import ARTICLES, compare

old = dict.fromkeys(ARTICLES, ["ChatGPT Pro subscribers can use a banked reset below 80% remaining."])
new = dict(old, banked=["ChatGPT Pro subscribers can use a banked reset below 50% remaining."])
alerts = compare(old, new)
assert len(alerts) == 1 and alerts[0][0] == "banked"
assert "80%" in alerts[0][1]["before"] and "50%" in alerts[0][1]["after"]
assert all(value in alerts[0][1]["impact"] for value in ("80", "50"))
print("Verified synthetic Pro reset change:", alerts[0][1])
