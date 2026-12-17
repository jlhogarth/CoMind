"""Run a signed native PROOF decision through the independent Test OIDC job."""
import os
import time
from urllib.error import HTTPError

from proof_signature import adjudicate, sha
from qualify_work import qualify
from worker import invoke, TASK


def main():
    qualification = qualify()
    status = invoke("review_status")
    if status.get("task") != TASK or status.get("identity") != "verified":
        raise ValueError("wrong reviewer identity")
    print("PROOF Test identity verified", os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_SHA"],
          "admitted", status["admitted"], flush=True)
    if os.environ["LIVE_REVIEW"] != "true":
        return
    deadline = time.monotonic() + 24 * 60
    announced = False
    while time.monotonic() < deadline:
        try:
            item = invoke("inspect")
        except HTTPError as error:
            if error.code != 403:
                raise
            if announced:
                raise RuntimeError("review revoked") from None
            time.sleep(15)
            continue
        if item.get("recorded"):
            print("Existing receipt, no repeated submission", item["digest"])
            return
        if not item.get("wait"):
            if item["digest"] != sha(item["body"].encode()):
                raise ValueError("recovered output mismatch")
            if not announced:
                print("Recovered output authenticated", item["digest"], flush=True)
                announced = True
            if item.get("ballot"):
                break
        time.sleep(12)
    else:
        raise TimeoutError("no authenticated signed decision within review window")
    verdict, findings = adjudicate(item, os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_SHA"], qualification)
    try:
        receipt = invoke("review", digest=item["digest"], verdict=verdict, findings=findings)
    except OSError:
        receipt = invoke("inspect")
    for result in (receipt, invoke("inspect")):
        if not result.get("recorded") or result.get("digest") != item["digest"] or result.get("verdict") != verdict:
            raise RuntimeError("PROOF decision unconfirmed")
    print("Private independent review verified", item["digest"], verdict)
    if verdict != "ACCEPT":
        raise RuntimeError("Independent hold. No return.")


if __name__ == "__main__":
    main()
