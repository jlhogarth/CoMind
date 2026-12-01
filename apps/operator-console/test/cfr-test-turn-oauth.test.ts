import assert from "node:assert/strict";
import test from "node:test";
import { testTurnOAuthRedirect } from "../src/lib/conversation-ui/test-turn-oauth";

test("Test turn Google sign-in returns to the fixture through a query-free URL", () => {
  const id = "919f5c8e-3bfb-481f-b654-64f47f3ea3af";
  const origin = "https://cfr-fixture-preview.vercel.app";
  assert.equal(testTurnOAuthRedirect(origin, id), origin + "/conversations/test/" + id);
  const legacyURL = origin + "/conversations?testConversationId=" + id + "&view=mobile";
  assert.equal(testTurnOAuthRedirect(legacyURL, id), origin + "/conversations/test/" + id);
});
