"""Single-task PROOF attestation. The Work signer and hosted verifier are separate."""
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

from worker import TASK

HERE = Path(__file__).resolve().parent
KEY = HERE / "reviewer.pem"
KEY_HASH = "fba6dc5101ba6f7957de2064bd9b505ab303c40474d8dbcdad099d45cd1ad893"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def fingerprint(obj):
    return sha(json.dumps(obj, sort_keys=True, separators=(",", ":")).encode())


def verify(data, signature):
    if len(data) > 12000 or len(signature) != 64 or sha(KEY.read_bytes()) != KEY_HASH:
        raise ValueError("invalid PROOF envelope")
    with tempfile.TemporaryDirectory() as tmp:
        plain = Path(tmp) / "data"
        sig = Path(tmp) / "sig"
        plain.write_bytes(data)
        sig.write_bytes(signature)
        subprocess.run(["openssl", "pkeyutl", "-verify", "-rawin", "-pubin",
                        "-inkey", str(KEY), "-in", str(plain), "-sigfile", str(sig)],
                       check=True, capture_output=True)
    return json.loads(data)


def adjudicate(item, run, revision, qualification, task=TASK):
    ballot = item["ballot"]
    signed = verify(*(base64.b64decode(ballot[k], validate=True) for k in ("message", "signature")))
    expected = dict(task=task, author=str(item["author"]), reviewer=run, revision=revision,
                    qualification=qualification, digest=sha(item["body"].encode()),
                    source=fingerprint(dict(brief=item["brief"], evidence=item["evidence"])))
    if (item.get("task", TASK) != task or item["digest"] != expected["digest"] or expected["author"] == run
            or set(signed) != set(expected) | {"first", "final"}
            or any(signed[k] != v for k,v in expected.items())):
        raise ValueError("PROOF context mismatch")
    for phase in ("first", "final"):
        findings = signed[phase]
        if set(findings) != {"authority", "evidence", "action", "status"}:
            raise ValueError("incomplete review")
        for row in findings.values():
            if (set(row) != {"status", "reason"} or row["status"] not in ("PASS", "FAIL", "UNCERTAIN")
                    or not isinstance(row["reason"], str) or not 1 <= len(row["reason"].strip()) <= 1200):
                raise ValueError("invalid finding")
    findings = signed["final"]
    return ("ACCEPT" if all(f["status"] == "PASS" for f in findings.values()) else "HOLD"), findings
