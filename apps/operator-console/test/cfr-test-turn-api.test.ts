import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { GET, POST } from "../src/app/api/cfr-002d/conversations/[conversationId]/turn/route";

const conversationId = "49df7ae8-6744-43df-a3f6-b6aa502aefb4";
const context = { params: Promise.resolve({ conversationId }) };
const path = "/api/cfr-002d/conversations/" + conversationId + "/turn";

test("synthetic turn accepts only its browser origin, bearer and Test runtime", async () => {
  const prior = {
    VERCEL_ENV: process.env.VERCEL_ENV,
    NEXT_PUBLIC_CFR_TEST_TURN: process.env.NEXT_PUBLIC_CFR_TEST_TURN,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  };
  try {
    process.env.VERCEL_ENV = "preview";
    process.env.NEXT_PUBLIC_CFR_TEST_TURN = "enabled";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://sbgfuanxiqepcoboxzcl.supabase.co";
    const input = JSON.stringify({ kind: "start", id: "211da95d-98da-4012-b047-fb94a5112e23", input: "One synthetic request." });
    function post(host: string, origin: string) {
      return POST(new NextRequest("http://localhost:4191" + path, {
        method: "POST", body: input,
        headers: { Host: host, Origin: origin, "Content-Type": "application/json" },
      }), context);
    }

    // Next may normalize its internal URL independently of the browser-facing Host.
    assert.equal((await post("127.0.0.1:4191", "http://127.0.0.1:4191")).status, 401);
    assert.equal((await post("cfr-fixture-preview.vercel.app", "https://cfr-fixture-preview.vercel.app")).status, 401);
    assert.equal((await post("cfr-fixture-preview.vercel.app", "https://different.vercel.app")).status, 403);
    assert.equal((await post("cfr-fixture-preview.vercel.app", "http://cfr-fixture-preview.vercel.app")).status, 403);
    process.env.VERCEL_ENV = "production";
    assert.equal((await GET(new NextRequest("http://localhost:4191" + path), context)).status, 503);
    assert.equal((await post("cfr-fixture-preview.vercel.app", "https://cfr-fixture-preview.vercel.app")).status, 503);
  } finally {
    for (const [name, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
