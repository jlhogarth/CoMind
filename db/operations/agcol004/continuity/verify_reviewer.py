import json,sys,types
live=types.ModuleType("live")
live.MODEL="fixture"
live.REVIEW_CHECKS=["authority","readiness","recovery","outputs"]
live.request=lambda *a,**k:None
sys.modules["live"]=live
import authority_review as reviewer
def decide(findings):
    responses=iter(findings)
    def request(*args,**kwargs):
        status,quote=next(responses)
        return {"done_reason":"stop","message":{"content":json.dumps({"status":status,"quote":quote})}}
    reviewer.request=request
    return reviewer.review_drafts({"RADAR":reviewer.RADAR,"Scout":reviewer.SCOUT},"fixture")[0]
valid=[("NONE",""),("NONE",""),("CLEAR",reviewer.RADAR),("CLEAR",reviewer.SCOUT)]
assert decide(valid)=="ACCEPT"
for i,bad in [(0,("NONE","nonexistent")),(1,("NONE",reviewer.RADAR)),(2,("CLEAR","the")),(2,("CLEAR","completed lease")),(3,("CLEAR","zero duplicates")),(3,("CLEAR","invented quote")),(3,("UNCERTAIN",""))]:
    trial=valid.copy()
    trial[i]=bad
    assert decide(trial)=="HOLD",(i,bad)
print("8 reviewer validator fixture checks passed")
