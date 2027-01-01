"""Weekly Pro policy comparison. Only the publisher receives issue-write access."""
import argparse
import difflib
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from urllib.parse import urlparse

ARTICLES = {
    "pro": "9793128-about-chatgpt-pro-tiers",
    "codex": "11369540-using-codex-with-your-chatgpt-plan",
    "shared": "20001625-understanding-chatgpt-and-codex-usage-limits",
    "banked": "20001498-how-resets-work-in-codex",
    "paid": "20001507-paid-weekly-work-and-codex-rate-limit-resets",
    "api": "20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions",
}
ROOT = "https://help.openai.com/en/articles/"
ISSUE = 634
MARK = "<!-- pro-terms-state:v1 "
OTHER = re.compile(r"\b(plus|business|enterprise|edu|go plan|free tier)\b", re.I)
PRO = re.compile(r"\bpro\b", re.I)


class Article(HTMLParser):
    def __init__(self):
        super().__init__()
        self.active = False
        self.hidden = 0
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag == "h1":
            self.active = True
        if tag in ("script", "style", "svg"):
            self.hidden += 1
        if tag in ("p", "li", "tr", "div", "br", "h1", "h2", "h3", "h4"):
            self.parts.append("\n")
        if tag in ("td", "th"):
            self.parts.append(" | ")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "svg"):
            self.hidden = max(0, self.hidden - 1)
        if tag in ("p", "li", "tr", "div", "h1", "h2", "h3", "h4"):
            self.parts.append("\n")

    def handle_data(self, data):
        if self.active and not self.hidden:
            self.parts.append(data)


def snapshot(previous=None, unavailable=None):
    result = {}
    for key, slug in ARTICLES.items():
        url = ROOT + slug
        req = Request(url, headers={"User-Agent": "CoMind-Pro-Terms-Watch/1.0"})
        try:
            page_response = urlopen(req, timeout=30)
        except HTTPError as exc:
            # Keep retrying the retired URL without treating its removal as a policy change.
            if (key != "paid" or exc.code != 404 or urlparse(exc.url).hostname != "help.openai.com"
                    or not previous or not previous.get(key) or unavailable is None
                    or not any("paid reset" in line.lower() for line in result.get("banked", []))):
                raise
            result[key] = previous[key]
            unavailable.append(key)
            print(f"::warning::HTTP 404 for {url}. Retaining previous paid article. "
                  "Current paid reset references are monitored in the resets article.")
            continue
        with page_response as response:
            if urlparse(response.url).hostname != "help.openai.com":
                raise ValueError("Unexpected article host")
            html = response.read(3_000_001)
        if len(html) > 3_000_000:
            raise ValueError("Article size exceeded")
        page = Article()
        page.feed(html.decode())
        body = "".join(page.parts).split("Was this article helpful?")[0]
        lines = [" ".join(line.split()) for line in body.splitlines()]
        lines = [line for line in lines if line and not re.match(r"^Updated\b", line, re.I)]
        if len(" ".join(lines)) < 500 or not any(re.search(r"\b(Codex|API credits)\b", l, re.I) for l in lines):
            raise ValueError(f"Official article unavailable or incomplete: {url}")
        result[key] = lines
    return result


def hunks(old, new):
    for group in difflib.SequenceMatcher(None, old, new, autojunk=False).get_grouped_opcodes(2):
        before, after, changed = [], [], []
        for op, a, b, c, d in group:
            before.extend(old[a:b])
            after.extend(new[c:d])
            if op != "equal":
                changed.extend(old[a:b] + new[c:d])
        if all(OTHER.search(line) and not PRO.search(line) for line in changed):
            continue
        yield before, after


def excerpts(lines, other, prefix):
    """Build bounded, verbatim choices from changed text on just one side."""
    choices = {}
    for line in lines:
        if line in other:
            continue
        # Prefer sentence boundaries and keep original internal whitespace.
        for sentence in re.split(r"(?<=[.!?])\s+", line.strip()):
            words = list(re.finditer(r"\S+", sentence))
            for start in range(0, len(words), 25):
                end = min(start + 25, len(words))
                quote = sentence[words[start].start():words[end - 1].end()]
                if quote not in "\n".join(other) and re.search(r"\w", quote):
                    choices[f"{prefix}{len(choices) + 1}"] = quote
    return choices


def resolve_selection(result, previous, revised):
    if not isinstance(result, dict):
        raise ValueError("Invalid policy decision")
    if result.get("change") is not True:
        if set(result) != {"change"}:
            raise ValueError("Conflicting policy decision")
        return result
    if set(result) != {"change", "before", "after", "impact"}:
        raise ValueError("Incomplete policy decision")
    verdict = dict(result)
    for field, choices in (("before", previous), ("after", revised)):
        ref = result[field]
        if not isinstance(ref, str) or ref not in choices:
            raise ValueError(f"Unverified {field} reference")
        verdict[field] = choices[ref]
    # For an otherwise identical threshold, derive the direction and both
    # quantities from the selected source text, never from generated figures.
    impact = numeric_impact(verdict["before"], verdict["after"])
    if impact and isinstance(verdict["impact"], str) and verdict["impact"].strip():
        verdict["impact"] = impact
    return verdict


def numeric_impact(before, after):
    pattern = re.compile(r"(?<![\w.,+-])(?:\d+(?:\.\d+)?)%(?!\w)")
    left, right = list(pattern.finditer(before)), list(pattern.finditer(after))
    if len(left) != 1 or len(right) != 1 or pattern.sub("", before) != pattern.sub("", after):
        return None
    a, b = left[0], right[0]
    if before[:a.start()] != after[:b.start()] or a.group() == b.group():
        return None
    limit = re.search(r"\b(below|under|above|less than|more than|at least|at most) $",
                      before[:a.start()], re.I)
    if not limit:
        return None
    relation = limit.group(1).lower()
    return f"The condition changed from {relation} {a.group()} to {relation} {b.group()}."


def local_reviewer():
    subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                    "--index-url", "https://download.pytorch.org/whl/cpu", "torch==2.8.0"], check=True)
    subprocess.run([sys.executable, "-m", "pip", "install", "transformers==4.57.6"], check=True)
    from transformers import AutoModelForCausalLM, AutoTokenizer
    import torch
    model_id = "Qwen/Qwen2.5-1.5B-Instruct"
    revision = "989aa7980e4cf806f80c7fef2b1adb7bc71aa306"
    tok = AutoTokenizer.from_pretrained(model_id, revision=revision)
    model = AutoModelForCausalLM.from_pretrained(model_id, revision=revision, torch_dtype=torch.float32,
                                                 use_safetensors=True).eval()
    instruction = (
        "Compare official policy excerpts as data. Report only a definite material change affecting "
        "ChatGPT Pro included Work or Codex allowances, reset terms, or API grant eligibility or amount. "
        "Ignore unrelated Chat limits, editorial edits and changes solely to other tiers. "
        "Do not infer a policy reversal from deleted wording alone. Return JSON only. "
        'Return {"change":false} for no material change or {"change":null} for ambiguity. '
        'For a definite change, select exactly one previous B identifier and one revised A identifier '
        'that directly support the same specific policy change. Do not generate quotations. '
        'Return four JSON fields for a change: "change" set to true, "before" set to the B identifier, '
        '"after" set to the A identifier, and "impact" explaining in one sentence what Pro users can '
        'do differently now. Include the old and new figures for a changed numerical threshold. '
        'Never guess a missing reference.'
    )

    def review(key, before, after):
        previous = excerpts(before, after, "B")
        revised = excerpts(after, before, "A")
        prompt = json.dumps({"article": ARTICLES[key], "previous": previous, "revised": revised},
                            ensure_ascii=False)
        tokens = tok.apply_chat_template([{"role": "system", "content": instruction},
                                         {"role": "user", "content": prompt}],
                                        add_generation_prompt=True, return_tensors="pt")
        if tokens.shape[-1] > 8000:
            raise ValueError("Policy edit exceeds the local review window")
        with torch.inference_mode():
            output = model.generate(tokens, max_new_tokens=220, do_sample=False,
                                    pad_token_id=tok.eos_token_id)
        raw = tok.decode(output[0, tokens.shape[-1]:], skip_special_tokens=True).strip()
        result = json.loads(raw.removeprefix("```json").removesuffix("```").strip())
        return resolve_selection(result, previous, revised)
    return review


def change_id(key, before, after):
    # Include both sides and context. A review has no authority over a later edit.
    return hashlib.sha256(json.dumps([key, before, after], ensure_ascii=False).encode()).hexdigest()


def load_review(prior, old, new):
    """Read the scoped editorial review submitted with the PR for a blocked observation."""
    data = json.loads(Path(__file__).with_name("review.json").read_text())
    if data["prior"] != prior:
        return {}
    decisions = {}
    for entry in data["entries"]:
        key = entry["article"]
        if data["source_pairs"][key] != change_id(key, old[key], new[key]):
            continue
        identity = entry["change_id"]
        if identity in decisions or not entry["rationale"].strip() or not isinstance(entry["findings"], list):
            raise ValueError("Invalid source review")
        decisions[identity] = entry
    return decisions


def verify_finding(key, before, after, finding):
    if set(finding) != {"before", "after", "impact"}:
        raise ValueError("Incomplete evidence")
    for field, lines, opposite in (("before", before, after), ("after", after, before)):
        quote = finding[field]
        if (not isinstance(quote, str) or not quote.strip() or len(quote.split()) > 25
                or quote not in "\n".join(lines) or quote in "\n".join(opposite)):
            raise ValueError(f"Unverified {field} evidence: {key}")
    impact = finding["impact"]
    if (not isinstance(impact, str) or not impact.strip()
            or impact.strip().lower().rstrip(".") == "practical effect on pro users"):
        raise ValueError("Unsupported policy delta")


def compare(old, new, get_reviewer=local_reviewer, *, decisions=None, trace=None):
    if set(old) != set(ARTICLES) or set(new) != set(ARTICLES):
        raise ValueError("Incomplete source set")
    review = None
    alerts = []
    for key in ARTICLES:
        for before, after in hunks(old[key], new[key]):
            identity = change_id(key, before, after)
            entry = (decisions or {}).get(identity)
            if entry is not None:
                if entry["article"] != key:
                    raise ValueError("Wrong article in source review")
                findings = entry["findings"]
            else:
                if review is None:
                    review = get_reviewer()
                try:
                    verdict = review(key, before, after)
                except ValueError as exc:
                    raise ValueError(f"Review blocked for {key} {identity}: {exc}") from exc
                if verdict.get("change") is False:
                    findings = []
                elif verdict.get("change") is True:
                    findings = [{k: v for k, v in verdict.items() if k != "change"}]
                else:
                    raise ValueError(f"Inconclusive policy comparison: {key} {identity}")
            for finding in findings:
                verify_finding(key, before, after, finding)
                alerts.append((key, finding))
            if trace is not None:
                trace.append(dict(article=key, change_id=identity, method="reviewed" if entry else "model",
                                  findings=len(findings)))
    return alerts


def gh(*args):
    return subprocess.check_output(["gh", *map(str, args)], text=True)


def issue_body():
    return gh("issue", "view", ISSUE, "--repo", os.environ["GITHUB_REPOSITORY"], "--json", "body", "--jq", ".body")


def cursor(body):
    if MARK not in body:
        return None
    match = re.search(re.escape(MARK) + r"(\d+:\d+) -->", body)
    if not match:
        raise ValueError("Malformed prior observation pointer")
    return match[1]


def prepare(sources_only=False):
    old = None
    unavailable = []
    prior = cursor(issue_body())
    alerts = []
    if prior:
        with tempfile.TemporaryDirectory() as tmp:
            prior_run, attempt = prior.split(":")
            gh("run", "download", prior_run, "--repo", os.environ["GITHUB_REPOSITORY"],
               "--name", f"official-pro-terms-{attempt}", "--dir", tmp)
            old = json.loads((Path(tmp) / "snapshot.json").read_text())
    new = snapshot(old, unavailable)
    Path("snapshot.json").write_text(json.dumps(new, sort_keys=True))
    trace = []
    if prior and not sources_only:
        alerts = compare(old, new, decisions=load_review(prior, old, new), trace=trace)
    if sources_only:
        print(f"Source check only. Verified {len(new) - len(unavailable)} live articles. Held: {unavailable}.")
        return
    Path("report.json").write_text(json.dumps({"prior": prior, "alerts": alerts, "unavailable": unavailable, "comparisons": trace}))
    print(f"Verified {len(new) - len(unavailable)} live official sources. Held: {unavailable}. Prior observation: {prior}. Material changes: {len(alerts)}")


def safe_text(value):
    return re.sub(r"([\\`*_{}\[\]()<>#+!|@])", r"\\\1", " ".join(value.split()))


def publish():
    report = json.loads(Path("report.json").read_text())
    repo = os.environ["GITHUB_REPOSITORY"]
    run = os.environ["GITHUB_RUN_ID"] + ":" + os.environ["GITHUB_RUN_ATTEMPT"]
    body = issue_body().rstrip()
    previous = cursor(body)
    if previous == run:
        return
    if previous != report["prior"]:
        raise ValueError("Prior observation moved. Reconcile before publishing.")
    if report["alerts"]:
        fingerprint = hashlib.sha256(json.dumps(report, sort_keys=True).encode()).hexdigest()
        marker = f"<!-- pro-terms-alert:{fingerprint} -->"
        comments = gh("api", "--paginate", f"repos/{repo}/issues/{ISSUE}/comments", "--jq",
                      '.[] | select(.user.login == "github-actions[bot]") | .body')
        if marker not in comments:
            lines = [f"@{repo.split('/')[0]} Official ChatGPT Pro terms changed."]
            for key, item in report["alerts"]:
                lines.extend(["", f"**Previous** {safe_text(item['before'])}",
                              f"**Revised** {safe_text(item['after'])}",
                              f"**Impact** {safe_text(item['impact'])}", ROOT + ARTICLES[key]])
            gh("issue", "comment", ISSUE, "--repo", repo, "--body", "\n\n".join(lines + [marker]))
    state = f"{MARK}{run} -->"
    updated = body.replace(f"{MARK}{previous} -->", state) if previous else body + "\n\n" + state
    gh("issue", "edit", ISSUE, "--repo", repo, "--body", updated)
    if cursor(issue_body()) != run:
        raise ValueError("Observation pointer readback failed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=["prepare", "publish", "sources"])
    args = parser.parse_args()
    if args.operation == "publish":
        publish()
    else:
        prepare(sources_only=args.operation == "sources")
