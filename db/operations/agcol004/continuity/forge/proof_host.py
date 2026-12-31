"""Run a signed native PROOF decision through the independent Test OIDC job."""
import os
import time
from urllib.error import HTTPError

from proof_signature import adjudicate, sha
from qualify_work import qualify, qualify_envelope
from worker import invoke, status_only


def main():
    qualify()  # Frozen historical benchmark, never a fresh-task admission.
    status = status_only("review_status", legacy_standby=True)
    print("PROOF Test identity verified", os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_SHA"],
          "admitted", status["admitted"], flush=True)
    if os.environ["LIVE_REVIEW"] != "true":
        return
    deadline = time.monotonic() + 24 * 60
    announced = False
    task = None
    qualification = None
    while time.monotonic() < deadline:
        current = status_only("review_status", task=task)
        if not current["admitted"]:
            if task is not None:
                raise RuntimeError("review revoked")
            time.sleep(15)
            continue
        task = current["task"]
        current_qualification = qualify_envelope(current["qualification"], task)
        if qualification is not None and qualification != current_qualification:
            raise ValueError("qualification changed")
        qualification = current_qualification
        try:
            item = invoke("inspect", task=task)
        except HTTPError as error:
            if error.code != 403:
                raise
            if announced:
                raise RuntimeError("review revoked") from None
            time.sleep(15)
            continue
        if item.get("recorded"):
            # A prior verdict must pass the same signed checks and HOLD handling.
            break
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
    verdict, findings = adjudicate(item, os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_SHA"], qualification, task)
    receipt = item
    if not item.get("recorded"):
        try:
            receipt = invoke("review", task=task, digest=item["digest"], verdict=verdict, findings=findings)
        except OSError:
            # Reconcile a possibly committed write. Never resubmit on uncertainty.
            receipt = invoke("inspect", task=task)
    for result in (receipt, invoke("inspect", task=task)):
        if (result.get("recorded") is not True or result.get("verdict") != verdict
                or result.get("findings") != findings
                or any(result.get(k) != item[k] for k in
                       ("task", "author", "body", "digest", "brief", "evidence", "ballot"))):
            raise RuntimeError("PROOF decision unconfirmed")
    print("Private independent review verified", item["digest"], verdict)
    if verdict != "ACCEPT":
        raise RuntimeError("Independent hold. No return.")


if __name__ == "__main__":
    main()
