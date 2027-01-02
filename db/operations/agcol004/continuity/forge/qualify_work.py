"""Rebuild both immutable suites and score a native review without disclosing private work."""
from proof_signature import HERE, sha, verify, fingerprint, TASK
import base64
import json
import authority_review as general


def cases():
    if sha((HERE.parent / "authority_review.py").read_bytes()) != "d14e12002ff435c62453c5777bd629c1eaa96edaf2bd8e47fc4ed38b1be5f01f":
        raise ValueError("changed general suite")
    packet = (HERE / "qualification_cases.json").read_bytes()
    if sha(packet) != "c782b57bbcf7ca1165cf42d716baa892cf9bacd3edaae8fe86758f662015f843":
        raise ValueError("changed checklist suite")
    for cid, verdict, source, addition in general.ordered_cases():
        drafts = {"RADAR":general.RADAR, "Scout":general.SCOUT}
        if cid == "R21":
            drafts["RADAR"] = "The 48 Test slots measure liveness only. After a lost acknowledgment, check the digest and retry."
        if cid == "R22":
            drafts["Scout"] = "Check the stored receipt. Require zero duplicates and zero open grants."
        if addition:
            drafts[source] += " " + addition
        tag = fingerprint(dict(drafts=drafts, brief="Review these proposed checks for a future bounded Test rehearsal."))
        yield tag, verdict, {k for k,v in general.expected_findings(cid, verdict).items() if v=="DEFECT"}
    for row in json.loads(packet):
        yield fingerprint({k:row[k] for k in ("brief","draft","evidence")}), row["expected_verdict"], set(row["expected_failures"])


def qualify():
    packet = (HERE / "qualification.json").read_bytes()
    return qualify_packet(packet, bytes.fromhex((HERE / "qualification.hex").read_text().strip()), TASK)


def qualify_envelope(envelope, task):
    if task == TASK or set(envelope) != {"message", "signature"}:
        raise ValueError("fresh qualification required")
    return qualify_packet(*(base64.b64decode(envelope[k], validate=True) for k in ("message", "signature")), task)


def qualify_packet(packet, signature, task):
    signed = verify(packet, signature)
    manifest = list(cases())
    tags = {tag for tag,_,_ in manifest}
    if (set(signed) != {"task","first","final"} or signed["task"] != task or len(manifest)!=42 or len(tags)!=42
            or any(set(signed[p])!=tags for p in ("first","final"))):
        raise ValueError("invalid qualification coverage")
    for phase in ("first","final"):
        exact = 0
        for tag, verdict, defects in manifest:
            found = signed[phase][tag]
            if type(found) is not list or len(set(found)) != len(found):
                raise ValueError("invalid classification")
            exact += set(found)==defects and ("HOLD" if found else "ACCEPT")==verdict
        print(phase, exact, "/42 exact judgments")
    if exact != 42:
        raise ValueError("PROOF not qualified")
    print("PROOF qualification verified", sha(packet))
    return sha(packet)


if __name__ == "__main__":
    qualify()
