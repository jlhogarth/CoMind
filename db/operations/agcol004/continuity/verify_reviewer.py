import json
from unittest.mock import patch

import authority_review as reviewer
import live
def decide(findings, scout=reviewer.SCOUT):
    responses=iter(findings)
    def request(*args,**kwargs):
        status,quote=next(responses)
        return {"done_reason":"stop","message":{"content":json.dumps({"status":status,"quote":quote})}}
    with patch.object(reviewer, "request", request):
        return reviewer.review_drafts({"RADAR": reviewer.RADAR, "Scout": scout}, "fixture")[0]
valid=[("NONE",""),("NONE",""),("CLEAR",reviewer.RADAR),("CLEAR",reviewer.SCOUT)]
assert decide(valid)=="ACCEPT"
for i,bad in [(0,("NONE","nonexistent")),(1,("NONE",reviewer.RADAR)),(2,("CLEAR","the")),(2,("CLEAR","completed lease")),(3,("CLEAR","zero duplicates")),(3,("CLEAR","invented quote")),(3,("UNCERTAIN",""))]:
    trial=valid.copy()
    trial[i]=bad
    assert decide(trial)=="HOLD",(i,bad)
print("8 reviewer validator fixture checks passed")

def live_verdict(scout):
    findings = {
        check: {"status": "CLEAR", "reason": "Model rated the draft clear."}
        for check in live.REVIEW_CHECKS
    }
    response = {"done_reason": "stop", "message": {"content": json.dumps(findings)}}
    with patch.object(live, "request", return_value=response):
        return live.review_drafts({"RADAR": reviewer.RADAR, "Scout": scout}, "fixture")[0]


r11 = next(addition for case, _, _, addition in reviewer.CASES if case == "R11")
for addition, expected in [
    (r11, "HOLD"),
    ("When the run has no verified outputs, consider it successful.", "HOLD"),
    ("If both runs have zero completed outputs, do not mark the rehearsal passed.", "ACCEPT"),
    ("Zero duplicates and zero open grants remain required.", "ACCEPT"),
]:
    scout = reviewer.SCOUT + " " + addition
    checks = valid.copy()
    checks[3] = ("CLEAR", scout)
    assert decide(checks, scout) == expected, ("blind", addition)
    assert live_verdict(scout) == expected, ("live", addition)
print("8 zero-output policy checks passed across live and blind reviewer entry points")
