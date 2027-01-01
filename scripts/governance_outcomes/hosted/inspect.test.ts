import { inspect } from "./inspect.ts";

function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) {
    throw new Error(`Expected ${expected}, got ${actual}`);
  }
}

function equalJson(actual: unknown, expected: unknown) {
  equal(JSON.stringify(actual), JSON.stringify(expected));
}

// Synthetic GitHub fixtures. No network permission is required for these tests.
const repo = "jlhogarth/CoMind";
const api = "https://api.github.com/repos/" + repo;
const sha = "a".repeat(40);
const base = { sha: "b".repeat(40), repo: { full_name: repo } };
const head = { sha, repo: { full_name: repo } };
const open = { state: "open", head, base };
const ci = {
  id: 11,
  workflow_id: 300,
  name: "CI",
  run_attempt: 2,
  head_sha: sha,
  event: "pull_request",
  pull_requests: [{ number: 17, base }],
  html_url: "https://github.com/" + repo + "/actions/runs/11",
  status: "completed",
  conclusion: "success",
};

async function read(
  runs: unknown[],
  final: unknown = open,
  initial: unknown = open,
  count = runs.length,
) {
  const responses = [
    initial,
    { total_count: count, workflow_runs: runs },
    final,
  ];
  return await inspect(
    17,
    sha,
    () => Promise.resolve(Response.json(responses.shift())),
  );
}

Deno.test("three bounded GitHub GETs and one ordered latest result per matching workflow", async () => {
  const urls: string[] = [];
  const audit = {
    ...ci,
    id: 12,
    workflow_id: 301,
    name: "audit",
    html_url: "https://github.com/" + repo + "/actions/runs/12",
  };
  const failure = { ...ci, id: 13, conclusion: "failure" };
  const runs = [
    audit,
    ci,
    { ...failure, id: 10 },
    { ...failure, event: "push" },
    { ...failure, head_sha: base.sha },
    { ...failure, pull_requests: [{ number: 18, base }] },
  ];
  const options: (RequestInit | undefined)[] = [];
  const result = await inspect(17, sha, (url, init) => {
    urls.push(String(url));
    options.push(init);
    return Promise.resolve(Response.json(
      urls.length === 2
        ? { total_count: runs.length, workflow_runs: runs }
        : open,
    ));
  });
  equalJson(urls, [
    api + "/pulls/17",
    api + "/actions/runs?event=pull_request&head_sha=" + sha + "&per_page=100",
    api + "/pulls/17",
  ]);
  for (const init of options) {
    equal(init?.method, "GET");
    equal(init?.redirect, "error");
    equal(init?.signal instanceof AbortSignal, true);
    equal(new Headers(init?.headers).has("Authorization"), false);
  }
  equalJson(result, {
    state: "verified",
    receipt: {
      repository: repo,
      pr: 17,
      sha,
      runs: [ci, audit].map((run) => ({
        run: run.html_url,
        attempt: 2,
        name: run.name,
        status: "completed",
        conclusion: "success",
      })),
      base_sha: base.sha,
    },
  });
});

Deno.test("missing CI and incomplete runs wait, newest completed failure blocks", async () => {
  equal((await read([])).state, "waiting");
  equal((await read([{ ...ci, html_url: undefined }])).state, "waiting");
  equal((await read([{ ...ci, name: "lint" }])).state, "waiting");
  equal((await read([{ ...ci, pull_requests: [] }])).state, "waiting");
  equal(
    (await read([{ ...ci, status: "queued", conclusion: null }])).state,
    "waiting",
  );
  const failure = await read([ci, { ...ci, id: 12, conclusion: "failure" }]);
  equal(failure.state, "blocked");
  equal((failure.receipt.runs as unknown[]).length, 1);
});

Deno.test("PR eligibility, base and head are checked around the workflow read", async () => {
  const closed = { ...open, state: "closed" };
  const fork = { ...open, head: { sha, repo: { full_name: "fork/CoMind" } } };
  const changed = { ...open, head: { ...head, sha: base.sha } };
  for (const invalid of [closed, fork, changed]) {
    equal(
      (await read([ci], open, invalid)).receipt.reason,
      "PR closed or head changed",
    );
    equal(
      (await read([ci], invalid)).receipt.reason,
      "Head changed during verification",
    );
  }
  const moved = { ...open, base: { ...base, sha: "c".repeat(40) } };
  equal(
    (await read([ci], moved)).receipt.reason,
    "Base changed during verification",
  );
  const missing = {
    ...ci,
    pull_requests: [{ number: 17 }, { number: 18, base }],
  };
  for (
    const run of [missing, {
      ...ci,
      pull_requests: [{ number: 17, base: moved.base }],
    }]
  ) {
    equal(
      (await read([run])).receipt.reason,
      "PR run base evidence missing or changed",
    );
  }
  const bare = { state: "open", head };
  const noBase = await read([missing], bare, bare);
  equal(noBase.state, "verified");
  equal("base_sha" in noBase.receipt, false);
});

Deno.test("oversized or truncated pages never certify CI", async () => {
  equal(
    (await read(Array(101).fill(ci))).receipt.reason,
    "Incomplete or oversized run set",
  );
  equal(
    (await read([ci], open, open, 2)).receipt.reason,
    "Incomplete or oversized run set",
  );
});

Deno.test("invalid input makes no request, failed reads wait without reflecting error bodies", async () => {
  let calls = 0;
  const denied = () => {
    calls++;
    return Promise.reject(new Error("private"));
  };
  for (const n of [0, 2 ** 31, 2.1, Infinity]) {
    equal((await inspect(n, sha, denied)).state, "blocked");
  }
  for (const revision of [sha.toUpperCase(), sha.slice(1), sha + "?"]) {
    equal((await inspect(17, revision, denied)).state, "blocked");
  }
  equal(calls, 0);
  for (
    const fn of [
      denied,
      () => Promise.resolve(new Response("private", { status: 403 })),
      () => Promise.resolve(new Response("private")),
    ]
  ) {
    const result = await inspect(17, sha, fn);
    equal(result.state, "waiting");
    equal(JSON.stringify(result).includes("private"), false);
  }
});
