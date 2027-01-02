"""Inventory source candidates in a complete recursive GitHub Git Trees response.

Usage: python brand_source_inventory.py < tree.json > inventory.json
Run once per pinned source revision. The caller owns acquisition and authorization.
"""
import json
from pathlib import PurePosixPath
import re
import sys


def surface(path):
    if path.suffix.lower() in {".html", ".htm"}:
        return "HTML document"
    if path.suffix.lower() in {".css", ".scss"}:
        return "stylesheet"
    if path.suffix in {".js", ".jsx", ".ts", ".tsx"}:
        if path.stem in {"page", "layout"} and "app" in path.parts[:-1]:
            return "Next.js " + path.stem
        if "components" in path.parts[:-1]:
            return "component candidate"
    return None


def inventory(tree):
    if tree.get("truncated") is not False or not isinstance(tree.get("tree"), list):
        raise ValueError("A complete recursive GitHub tree is required")
    if not re.fullmatch(r"[a-f0-9]{40}", tree["sha"]):
        raise ValueError("Invalid source tree SHA")
    paths = set()
    rows = []
    for entry in tree["tree"]:
        name = entry["path"]
        if name in paths:
            raise ValueError("Duplicate path in tree")
        paths.add(name)
        if entry["type"] != "blob" or entry["mode"] not in {"100644", "100755"}:
            continue
        kind = surface(PurePosixPath(name))
        if kind:
            if not re.fullmatch(r"[a-f0-9]{40}", entry["sha"]):
                raise ValueError("Invalid source blob SHA")
            rows.append({"path": name, "kind": kind, "blob": entry["sha"]})
    return {"tree_sha": tree["sha"], "entries_scanned": len(paths),
            "sources": sorted(rows, key=lambda row: row["path"])}


if __name__ == "__main__":
    try:
        print(json.dumps(inventory(json.load(sys.stdin)), indent=2))
    except (ValueError, KeyError, TypeError) as error:
        sys.exit(f"Inventory blocked: {error}")
