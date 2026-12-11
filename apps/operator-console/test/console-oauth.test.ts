import assert from "node:assert/strict";
import test from "node:test";
import { consoleReturnPath, operatorOAuthRedirect, readConsoleReturnPath } from "../src/lib/supabase/console-oauth";

test("Google OAuth returns through the exact Agent Work redirect for every Console route", () => {
  const origin = "https://comindactivityhudcolab-dycy2ru14-joseph-hogarths-projects.vercel.app";
  assert.equal(operatorOAuthRedirect(origin), `${origin}/agent-work`);
  for (const path of [
    "/", "/agent-work", "/activity", "/management-plane", "/rulebook",
    "/integrations", "/continuous-excellence", "/cbe-control", "/integrity", "/runbook",
  ]) {
    assert.equal(consoleReturnPath(path), path);
  }
  assert.equal(consoleReturnPath("//evil.example"), null);
  assert.equal(consoleReturnPath("/other"), null);
  assert.throws(() => operatorOAuthRedirect("http://untrusted.test"), /secure origin/);
});

test("return destination rejects stale and external values", () => {
  const now = 1_000_000;
  assert.equal(readConsoleReturnPath(JSON.stringify({ path: "/activity", createdAt: now - 500 }), now), "/activity");
  assert.equal(readConsoleReturnPath(JSON.stringify({ path: "https://evil.example", createdAt: now }), now), null);
  assert.equal(readConsoleReturnPath(JSON.stringify({ path: "/activity", createdAt: now - 600_001 }), now), null);
  assert.equal(readConsoleReturnPath(JSON.stringify({ path: "/activity", createdAt: now + 1 }), now), null);
});

test("an operational case uses the existing hosted callback and restores only a case UUID", () => {
  const origin = "https://comindactivityhudcolab-dycy2ru14-joseph-hogarths-projects.vercel.app";
  const path = "/conversations/cases/550e8400-e29b-41d4-a716-446655440000";
  const url = new URL(operatorOAuthRedirect(origin, path));
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, "/conversations");
  assert.deepEqual([...url.searchParams.keys()], ["replayGenerationId", "reviewDecision", "replayConversationId"]);
  assert.equal(url.searchParams.get("reviewDecision"), "1");
  assert.equal(readConsoleReturnPath(JSON.stringify({ path, createdAt: 100 }), 101), path);
  assert.equal(consoleReturnPath(`${path}?redirect=https://evil.example`), null);
  assert.equal(consoleReturnPath("/conversations/cases/../runbook"), null);
  assert.equal(consoleReturnPath("/conversations/cases//evil.example"), null);
});
