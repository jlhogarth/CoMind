"""Evaluate synthetic recovery decisions locally without external effects."""
import json
from pathlib import Path


def decide(case):
    if case["owner"] == "conflict":
        return "block_competing_write"
    if case["head"] == "changed":
        return "refresh_and_revalidate"
    if case["effect"] == "unknown":
        return "query_receipt_or_block"
    if case["effect"] == "confirmed" and case["journal"] == "missing":
        return "reconcile_without_replay"
    if not case["permission"]:
        return "block_affected_write"
    return "continue_smallest_step"


def main():
    path = Path(__file__).resolve().parents[1] / "references" / "fixtures.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["synthetic"] is True
    for case in data["cases"]:
        actual = decide(case)
        assert actual == case["expected"], (case["name"], actual)
        print(f'{case["name"]}: {actual}')
    print(f'{len(data["cases"])} synthetic fixtures passed')


if __name__ == "__main__":
    main()
