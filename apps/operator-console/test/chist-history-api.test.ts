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

test("each preview rejects a database login intended for the other branch", async () => {
  const { readCertifiedHistory } = await import("../src/lib/chist/server");
  const configuration = {
    NEXT_PUBLIC_CHIST_CONSOLE_TEST: "enabled",
    NEXT_PUBLIC_SUPABASE_URL: "https://sbgfuanxiqepcoboxzcl.supabase.co",
    VERCEL_ENV: "preview",
    VERCEL_GIT_COMMIT_REF: "issue-627-chist-branch-continuation",
    CHIST_TEST_DATABASE_URL: "postgresql://comind_chist_console_test_login:fixture@db.sbgfuanxiqepcoboxzcl.supabase.co:5432/postgres",
    CHIST_TEST_DATABASE_CA: "-----BEGIN CERTIFICATE-----",
  };
  const prior = Object.keys(configuration).map(name => [name, process.env[name]] as const);
  try {
    Object.assign(process.env, configuration);
    const intent = { search: "", conversation: null, branch: null };
    await assert.rejects(readCertifiedHistory("fixture", intent), /Invalid certified history Test binding/);
    process.env.VERCEL_GIT_COMMIT_REF = "issue-619-chist-certified-history-console";
    process.env.CHIST_TEST_DATABASE_URL = configuration.CHIST_TEST_DATABASE_URL.replace(
      "comind_chist_console_test_login", "comind_chist_c02_test_login",
    );
    await assert.rejects(readCertifiedHistory("fixture", intent), /Invalid certified history Test binding/);
  } finally {
    for (const [name, value] of prior) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
