import assert from "node:assert/strict";
import test from "node:test";
import { beginGoogleSignIn, clearGoogleSignInError, testConsentUrl } from "../src/lib/ger-005-test/google-sign-in";

test("switching clears the current Test session before asking Google to select an account", async () => {
  const calls: string[] = [];
  await beginGoogleSignIn({
    async signOut(options) {
      assert.deepEqual(options, { scope: "local" });
      calls.push("signOut");
      return { error: null };
    },
  }, {
    async signInWithOAuth({ provider, options }) {
      assert.deepEqual(calls, ["signOut"]);
      assert.equal(provider, "google");
      assert.deepEqual(options, {
        redirectTo: testConsentUrl,
        scopes: "openid email profile",
        queryParams: { prompt: "select_account" },
      });
      calls.push("signIn");
      return { data: { provider, url: testConsentUrl }, error: null };
    },
  });
  assert.deepEqual(calls, ["signOut", "signIn"]);
});

test("switching never starts Google sign-in after a current-session sign-out failure", async () => {
  await assert.rejects(beginGoogleSignIn({
    async signOut() { throw new Error("sign-out unavailable"); },
  }, {
    async signInWithOAuth() { assert.fail("OAuth must not start"); },
  }), /sign-out unavailable/);
});

test("OAuth failure parameters are removed before a code exchange or display", () => {
  for (const suffix of [
    "?code=callback&error=access_denied&error_description=provider",
    "?code=callback#error=access_denied&error_code=unexpected_failure",
  ]) {
    const url = new URL(testConsentUrl + suffix);
    assert.equal(clearGoogleSignInError(url), true);
    assert.equal(url.href, testConsentUrl);
  }
  const success = new URL(testConsentUrl + "?code=callback");
  assert.equal(clearGoogleSignInError(success), false);
  assert.equal(success.searchParams.get("code"), "callback");
});
