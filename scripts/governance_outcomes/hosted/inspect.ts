// Keep the GitHub read and receipt format in sync with runtime.py::inspect_ci.
const repo = "jlhogarth/CoMind";
const api = "https://api.github.com/repos/" + repo;

type Result = {
  state: "verified" | "blocked" | "waiting";
  receipt: Record<string, unknown>;
};

type Run = {
  id: number;
  workflow_id: number;
  event: string;
  head_sha: string;
  pull_requests: { number: number; base?: { sha: string } }[];
  html_url: string;
  run_attempt: number;
  name: string;
  status: string;
  conclusion: string | null;
};

function blocked(reason: string): Result {
  return { state: "blocked", receipt: { reason } };
}

export async function inspect(
  pr: number,
  sha: string,
  fetcher = fetch,
): Promise<Result> {
  if (
    !Number.isInteger(pr) || pr < 1 || pr > 2147483647 ||
    typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)
  ) {
    return blocked("Invalid pull request or commit SHA");
  }

  async function get(path: string) {
    const response = await fetcher(api + path, {
      method: "GET",
      headers: {
        "User-Agent": "CoMind-Test-Outcome-Reader",
        Accept: "application/vnd.github+json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("GitHub read failed");
    }
    return await response.json();
  }

  async function checkHead() {
    const p = await get("/pulls/" + pr);
    return {
      valid: p.state === "open" && p.head?.repo?.full_name === repo &&
        p.head.sha === sha,
      base: p.base?.repo?.full_name === repo ? p.base.sha : undefined,
    };
  }

  try {
    const first = await checkHead();
    if (!first.valid) return blocked("PR closed or head changed");
    const page = await get(
      "/actions/runs?event=pull_request&head_sha=" + sha + "&per_page=100",
    );
    if (
      !Array.isArray(page.workflow_runs) || page.total_count > 100 ||
      page.total_count !== page.workflow_runs.length
    ) {
      return blocked("Incomplete or oversized run set");
    }
    const latest = new Map<number, Run>();
    for (const run of page.workflow_runs as Run[]) {
      if (
        run.head_sha !== sha || run.event !== "pull_request" ||
        !run.pull_requests.some((link) => link.number === pr)
      ) continue;
      if (
        !Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.workflow_id)
      ) {
        return blocked("Invalid workflow identity");
      }
      const previous = latest.get(run.workflow_id);
      if (!previous || run.id > previous.id) latest.set(run.workflow_id, run);
    }
    const last = await checkHead();
    if (!last.valid) return blocked("Head changed during verification");
    if (first.base !== last.base) {
      return blocked("Base changed during verification");
    }
    const selected = [...latest.values()].sort((a, b) => a.id - b.id);
    // Missing provider keys raise in the Python reader. Never serialize a
    // partial run as verified evidence when a JSON field is absent.
    if (
      selected.some((r) =>
        typeof r.html_url !== "string" ||
        !Number.isSafeInteger(r.run_attempt) ||
        typeof r.name !== "string" || typeof r.status !== "string" ||
        (r.conclusion !== null && typeof r.conclusion !== "string")
      )
    ) throw new Error("Missing GitHub workflow evidence");
    const runs = selected.map((r) => ({
      run: r.html_url,
      attempt: r.run_attempt,
      name: r.name,
      status: r.status,
      conclusion: r.conclusion,
    }));
    const receipt: Record<string, unknown> = {
      repository: repo,
      pr,
      sha,
      runs,
    };
    if (first.base) {
      receipt.base_sha = first.base;
      if (
        selected.some((r) =>
          !r.pull_requests.some((link) =>
            link.number === pr && link.base?.sha === first.base
          )
        )
      ) return blocked("PR run base evidence missing or changed");
    }
    if (
      !runs.some((r) => r.name === "CI") ||
      runs.some((r) => r.status !== "completed")
    ) {
      return { state: "waiting", receipt };
    }
    return {
      state: runs.every((r) => r.conclusion === "success")
        ? "verified"
        : "blocked",
      receipt,
    };
  } catch {
    // Transport failures are retried by the worker within its own read budget.
    // Do not propagate provider response bodies into an assignment receipt.
    return { state: "waiting", receipt: { reason: "GitHub read unavailable" } };
  }
}
