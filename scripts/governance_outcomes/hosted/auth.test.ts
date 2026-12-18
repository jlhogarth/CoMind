/** Synthetic signers and a local JWKS response exercise the production verification path offline. */
import { exportJWK, generateKeyPair, SignJWT } from "npm:jose@6.3.1";
import { authenticate } from "./auth.ts";

Deno.test("only the assigned PR workflow with a current GitHub machine identity is accepted", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(publicKey), kid: "fixture", alg: "RS256" };
  const audience = "https://outcomes.test/verify";
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: "https://token.actions.githubusercontent.com",
    aud: audience,
    iat: now - 5,
    exp: now + 295,
    sha: "a".repeat(40),
    repository: "jlhogarth/CoMind",
    repository_id: "1028814081",
    actor_id: "83435038",
    event_name: "pull_request",
    ref: "refs/pull/647/merge",
    head_ref: "issue-646-governance-autonomous-implementation",
    base_ref: "main",
    workflow_ref: "jlhogarth/CoMind/.github/workflows/governance-outcomes-test.yml@refs/pull/647/merge",
    run_id: "101",
    run_attempt: "2",
  };
  const sign = (patch: Record<string, unknown>, key = privateKey, alg = "RS256") =>
    new SignJWT({ ...claims, ...patch }).setProtectedHeader({ alg, kid: jwk.kid }).sign(key);
  const request = (authorization: string) => new Request(audience, { headers: { authorization } });
  async function deny(req: Request, reason: string) {
    try {
      await authenticate(req, audience);
    } catch (error) {
      if (error instanceof Error && error.message === "Unauthorized") return;
      throw new Error("Unexpected authentication error");
    }
    throw new Error("Accepted invalid " + reason);
  }

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    if (String(url) !== claims.iss + "/.well-known/jwks" || new Headers(init?.headers).has("authorization")) {
      throw new Error("Unexpected key request");
    }
    return Promise.resolve(Response.json({ keys: [jwk] }));
  };
  try {
    const result = await authenticate(request("Bearer " + await sign({})), audience);
    if (
      result.runId !== claims.run_id || result.attempt !== claims.run_attempt ||
      result.sha !== claims.sha || result.expires !== claims.exp || Object.keys(result).length !== 4
    ) throw new Error("Incorrect machine identity");
    await deny(new Request(audience), "missing credentials");
    await deny(request("Bearer malformed"), "malformed credentials");
    const other = await generateKeyPair("RS256");
    await deny(request("Bearer " + await sign({}, other.privateKey)), "signature");
    const alternative = await generateKeyPair("RS512");
    await deny(request("Bearer " + await sign({}, alternative.privateKey, "RS512")), "algorithm");
    for (
      const patch of [
        { iss: "https://other.test" },
        { aud: "other" },
        { aud: [audience, "other"] },
        { iat: now + 60 },
        { exp: now - 1 },
        { exp: now + 296 },
        { exp: undefined },
        { nbf: now + 60 },
        { sha: "A".repeat(40) },
        { sha: "a".repeat(39) },
        { repository: "other/CoMind" },
        { repository_id: "1" },
        { actor_id: "1" },
        { event_name: "pull_request_target" },
        { ref: "refs/pull/648/merge" },
        { head_ref: "other" },
        { base_ref: "other" },
        { workflow_ref: claims.workflow_ref + "x" },
        { run_id: "0" },
        { run_attempt: 1 },
        { run_attempt: "1.1" },
      ]
    ) {
      await deny(request("Bearer " + await sign(patch)), Object.keys(patch)[0]);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
