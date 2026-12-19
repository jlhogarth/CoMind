import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { POST } from "../src/app/api/chist/history/route";

test("certified history rejects different origins, missing authorization and Production", async () => {
  const properties = ["NEXT_PUBLIC_CHIST_CONSOLE_TEST", "NEXT_PUBLIC_SUPABASE_URL", "VERCEL_ENV"] as const;
  const prior = properties.map(name => process.env[name]);
  const host = "fixture-chist.vercel.app";
  const request = (origin: string) => new NextRequest("http://localhost:3000/api/chist/history", {
    method: "POST",
    headers: { Host: host, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ search: "" }),
  });
  try {
    process.env.NEXT_PUBLIC_CHIST_CONSOLE_TEST = "enabled";
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://sbgfuanxiqepcoboxzcl.supabase.co";
    process.env.VERCEL_ENV = "preview";
    assert.equal((await POST(request("https://unrelated.vercel.app"))).status, 403);
    const denied = await POST(request("https://" + host));
    assert.equal(denied.status, 401);
    assert.equal(denied.headers.get("cache-control"), "private, no-store");
    process.env.VERCEL_ENV = "production";
    assert.equal((await POST(request("https://" + host))).status, 503);
  } finally {
    properties.forEach((name, index) => {
      if (prior[index] === undefined) delete process.env[name];
      else process.env[name] = prior[index];
    });
  }
});
