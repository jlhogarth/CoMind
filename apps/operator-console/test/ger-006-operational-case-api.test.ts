import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET, POST } from "../src/app/api/ger-006/cases/[caseId]/route";

const caseId = "e52ef427-d720-49bc-b43d-8de7b0ebf974";
const unrelatedUserId = "bae06e30-6e46-4971-a757-d895a35d35a6";
const casePath = "/api/ger-006/cases/" + caseId;
const context = { params: Promise.resolve({ caseId }) };

const testEnvironment = {
  VERCEL_ENV: "preview",
  NEXT_PUBLIC_CFR_TEST_REPLAY: "enabled",
  NEXT_PUBLIC_SUPABASE_URL: "https://sbgfuanxiqepcoboxzcl.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key",
};

test("a signed-in identity without case access receives no evidence or access details", async (t) => {
  const requests: string[] = [];
  const prior = Object.entries(testEnvironment).map(([key, value]) => {
    const saved = process.env[key];
    process.env[key] = value;
    return [key, saved] as const;
  });

  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    requests.push(path);
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer unrelated-test-session");
    if (path === "/auth/v1/user") {
      return Response.json({ id: unrelatedUserId, aud: "authenticated", role: "authenticated" });
    }
    assert.equal(path, "/rest/v1/rpc/operator_ger006_operational_test_case");
    assert.deepEqual(JSON.parse(String(init?.body)), { p_case_id: caseId });
    return Response.json(null);
  });

  try {
    const denied = await GET(new NextRequest("http://localhost" + casePath, {
      headers: { Authorization: "Bearer unrelated-test-session" },
    }), context);
    assert.equal(denied.status, 404);
    assert.equal(denied.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await denied.json(), { error: "Case not found" });
    assert.deepEqual(requests, ["/auth/v1/user", "/rest/v1/rpc/operator_ger006_operational_test_case"]);

    requests.length = 0;
    const signedOut = await GET(new NextRequest("http://localhost" + casePath), context);
    assert.equal(signedOut.status, 401);
    assert.deepEqual(requests, []);

    process.env.VERCEL_ENV = "production";
    const production = await GET(new NextRequest("http://localhost" + casePath, {
      headers: { Authorization: "Bearer unrelated-test-session" },
    }), context);
    assert.equal(production.status, 404);
    assert.deepEqual(requests, []);
  } finally {
    for (const [key, value] of prior) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});


test("operational signing uses the explicit preview flag and returns only a matching receipt", async (t) => {
  const names = { ...testEnvironment, GER_006_OPERATIONAL_TEST_REVIEW: "enabled" };
  const before = Object.entries(names).map(([key, value]) => {
    const previous = process.env[key];
    process.env[key] = value;
    return [key, previous] as const;
  });
  t.after(() => {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const body = { caseDigest: "b".repeat(64), sourceDigest: "a".repeat(64), disposition: "defer" };
  const receipt = {
    state: "signed",
    sourceDigest: body.sourceDigest,
    sourceRevision: "a".repeat(40),
    receiptId: "e52ef427-d720-49bc-b43d-8de7b0ebf975",
    receiptDigest: "c".repeat(64),
    disposition: body.disposition,
    decidedAt: "2026-12-07T14:00:00+00:00",
  };
  const request = (token: string) => new NextRequest("http://localhost" + casePath, {
    method: "POST", headers: { Authorization: "Bearer " + token },
    body: JSON.stringify(body),
  });
  let rpcCalls = 0;
  let response: Response | undefined;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (path === "/auth/v1/user") {
      return Response.json({ id: unrelatedUserId, aud: "authenticated", role: "authenticated" });
    }
    assert.equal(path, "/rest/v1/rpc/operator_ger006_operational_test_review");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      p_case_id: caseId, p_case_digest: body.caseDigest,
      p_source_digest: body.sourceDigest, p_disposition: body.disposition,
    });
    rpcCalls++;
    if (!response) throw Error("Review response fixture missing");
    return response;
  });

  delete process.env.GER_006_OPERATIONAL_TEST_REVIEW;
  assert.equal((await POST(request("session"), context)).status, 404);
  assert.equal(rpcCalls, 0);
  process.env.GER_006_OPERATIONAL_TEST_REVIEW = "enabled";

  response = Response.json({ code: "42501", message: "Private authorization details" }, { status: 403 });
  const denied = await POST(request("unrelated"), context);
  assert.equal(denied.status, 404);
  assert.deepEqual(await denied.json(), { error: "Case not found" });

  response = Response.json({ code: "PT409" }, { status: 409 });
  assert.equal((await POST(request("reviewer"), context)).status, 409);
  response = Response.json({ ...receipt, sourceDigest: "d".repeat(64) });
  assert.equal((await POST(request("reviewer"), context)).status, 503);
  response = Response.json(receipt);
  const accepted = await POST(request("reviewer"), context);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await accepted.json(), receipt);
  assert.equal(rpcCalls, 4);
});
