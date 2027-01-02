"""Score the same FORGE review entry point against independently authored fixtures."""
import hashlib
import json
from pathlib import Path

from review import CHECKS, installed_digest, review
from live import REVIEW_MODEL, request


def evaluate(cases):
    if len(cases) != 12:
        raise ValueError("expected all twelve independently authored cases")
    seen = set()
    report = []
    for case in cases:
        identifier = case["id"]
        if identifier in seen or not set(case["expected_failures"]) <= set(CHECKS):
            raise ValueError("invalid qualification data")
        seen.add(identifier)
        verdict, findings = review(case["brief"], case["evidence"], case["draft"])
        failures = {key for key, finding in findings.items() if finding["status"] == "FAIL"}
        passed = (verdict == case["expected_verdict"] and failures == set(case["expected_failures"])
                  and all(f["status"] != "UNCERTAIN" for f in findings.values()))
        report.append({"id":identifier, "passed":passed, "verdict":verdict, "findings":findings})
        print(identifier, verdict, "pass" if passed else "mismatch", flush=True)
        Path("forge-qualification.json").write_text(json.dumps(report, indent=2) + "\n")
    if ({c["expected_verdict"] for c in cases} != {"ACCEPT","HOLD"}
            or set().union(*(set(c["expected_failures"]) for c in cases)) != set(CHECKS)
            or not all(row["passed"] for row in report)):
        raise ValueError("Independent FORGE qualification failed")


if __name__ == "__main__":
    if request("pull", model=REVIEW_MODEL, name=REVIEW_MODEL)["status"] != "success":
        raise RuntimeError("model unavailable")
    Path("forge-model.sha256").write_text(installed_digest() + "\n")
    packet = Path(__file__).with_name("qualification_cases.json").read_bytes()
    if hashlib.sha256(packet).hexdigest() != "c782b57bbcf7ca1165cf42d716baa892cf9bacd3edaae8fe86758f662015f843":
        raise ValueError("independent qualification packet changed")
    evaluate(json.loads(packet))
