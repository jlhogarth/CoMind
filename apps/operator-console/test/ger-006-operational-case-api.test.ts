import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET } from "../src/app/api/ger-006/cases/[caseId]/route";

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
