"""Isolated candidate trial. Keep the signed frozen evaluator byte-for-byte intact."""
import argparse
import json
from pathlib import Path
from unittest.mock import patch

import authority_review
import live

MODE = {"candidate": "bounded-reasoning", "model": live.REVIEW_MODEL, "num_predict": 1536}


def candidate_request(original):
    def apply(path, **payload):
        if path != "chat" or payload.get("model") != MODE["model"]:
            raise ValueError("candidate only permits bounded local review prompts")
        return original(path, **(payload | {"think": True, "options":
                           (payload["options"] | {"num_predict": MODE["num_predict"]})}))
    return apply


def evaluate(shard):
    Path("review-candidate.json").write_text(json.dumps(MODE) + "\n")
    with patch.object(live, "request", candidate_request(live.request)):
        authority_review.evaluate(shard)


def verify(root):
    reports = sorted(root.glob("*/authority-review.json"))
    if len(reports) != 6 or any(json.loads(report.with_name("review-candidate.json").read_text())
                                != MODE for report in reports):
        raise ValueError("incomplete or inconsistent isolated candidate receipts")
    authority_review.verify_reports(root)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--shard", type=int, choices=range(6))
    mode.add_argument("--verify", type=Path)
    args = parser.parse_args()
    if args.verify is not None:
        verify(args.verify)
    else:
        evaluate(args.shard)
