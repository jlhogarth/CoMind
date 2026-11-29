import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkGitHubInstallationAccess,
  type GitHubInstallationCheck,
} from "../src/lib/integration-gateway/github-installation";

const comind = { id: 1028814081, full_name: "jlhogarth/CoMind" };
const other = { id: 2, full_name: "test-fixture/other" };

test("only the exact single-repository installation credential passes", async () => {
  const request: typeof fetch = async (url, options) => {
    assert.equal(url, "https://api.github.com/installation/repositories?per_page=2");
    assert.equal(options?.redirect, "error");
    assert.equal(options?.cache, "no-store");
    assert.equal(new Headers(options?.headers).get("authorization"), "Bearer synthetic-test");
    return Response.json({ total_count: 1, repositories: [comind] });
  };
  assert.equal(await checkGitHubInstallationAccess("synthetic-test", request), "REPOSITORY_ACCESS_VERIFIED");
});

test("a missing credential does not call the provider", async () => {
  let called = false;
  const request: typeof fetch = async () => { called = true; return new Response(); };
  assert.equal(await checkGitHubInstallationAccess(undefined, request), "AUTH_REQUIRED");
  assert.equal(called, false);
});

test("refuses broad, missing, renamed, or malformed repository scope", async () => {
  const cases: [unknown, GitHubInstallationCheck][] = [
    [{ total_count: 100, repositories: [comind, other] }, "SCOPE_TOO_BROAD"],
    [{ total_count: 1, repositories: [other] }, "SCOPE_REQUIRED"],
    [{ total_count: 1, repositories: [{ ...other, full_name: comind.full_name }] }, "SCOPE_REQUIRED"],
    [{ total_count: 1, repositories: [{ ...comind, full_name: other.full_name }] }, "SCOPE_REQUIRED"],
    [{ total_count: 0, repositories: [] }, "SCOPE_REQUIRED"],
    [{ total_count: 0, repositories: [comind] }, "UNAVAILABLE"],
    [{ repositories: [comind] }, "UNAVAILABLE"],
  ];
  for (const [body, expected] of cases) {
    assert.equal(await checkGitHubInstallationAccess("synthetic-test", async () => Response.json(body)), expected);
  }
});

test("reports authentication, scope, rate limit and service failures separately", async () => {
  const cases: [Response, GitHubInstallationCheck][] = [
    [new Response(null, { status: 401 }), "AUTH_REQUIRED"],
    [new Response(null, { status: 403 }), "SCOPE_REQUIRED"],
    [new Response(null, { status: 404 }), "SCOPE_REQUIRED"],
    [new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } }), "RATE_LIMITED"],
    [new Response(null, { status: 429 }), "RATE_LIMITED"],
    [new Response(null, { status: 502 }), "UNAVAILABLE"],
    [new Response("not JSON"), "UNAVAILABLE"],
  ];
  for (const [response, expected] of cases) {
    assert.equal(await checkGitHubInstallationAccess("synthetic-test", async () => response), expected);
  }
  const fail: typeof fetch = async () => { throw new Error("synthetic transport failure"); };
  assert.equal(await checkGitHubInstallationAccess("synthetic-test", fail), "UNAVAILABLE");
});
