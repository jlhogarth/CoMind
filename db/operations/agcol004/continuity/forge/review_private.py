"""Read a completed, digest-verified FORGE draft and record one private PROOF verdict."""
import hashlib
import time
from urllib.error import HTTPError

from pathlib import Path

from review import installed_digest, review
from live import REVIEW_MODEL, request
from worker import invoke


def main():
    if request("pull", model=REVIEW_MODEL, name=REVIEW_MODEL)["status"] != "success":
        raise RuntimeError("model unavailable")
    if installed_digest() != Path("qualified/forge-model.sha256").read_text().strip():
        raise ValueError("live reviewer differs from qualified reviewer")
    deadline = time.monotonic() + 20 * 60
    while time.monotonic() < deadline:
        try:
            item = invoke("inspect")
        except HTTPError as error:
            if error.code != 403:
                raise
            time.sleep(15)
            continue
        if item.get("recorded"):
            print("Previously recorded private review reconciled.", item["digest"])
            return
        if item.get("wait"):
            time.sleep(15)
            continue
        break
    else:
        raise TimeoutError("private reviewer admission or output missing")
    digest = hashlib.sha256(item["body"].encode()).hexdigest()
    if digest != item["digest"]:
        raise ValueError("source digest mismatch")
    verdict, findings = review(item["brief"], item["evidence"], item["body"])
    try:
        receipt = invoke("review", digest=digest, verdict=verdict, findings=findings)
    except OSError:
        receipt = invoke("inspect")
    independent = invoke("inspect")
    for observed in (receipt, independent):
        if not observed.get("recorded") or observed.get("digest") != digest or observed.get("verdict") != verdict:
            raise RuntimeError("private verdict unconfirmed")
    print("Private review verified.", digest, verdict)


if __name__ == "__main__":
    main()
