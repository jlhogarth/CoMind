# CIG-002 founder operator access readiness

Issue: [#564](https://github.com/jlhogarth/CoMind/issues/564)
Environment: Development and Test
Authority: L4A, subject to the canonical Development Environment Contract and RuleBook
Production changes: none

## Purpose and ownership

Joseph's connected accounts are the primary operator path during development. They do not create an unrestricted agent identity or override service permissions. CoMind-hosted agents and deployed applications receive separate identities and scopes when their specific runtime integration is ready. CIG-001 remains the integration gateway; this document and the Console's dated observations extend it rather than replacing it.

## Evidence as of November 19, 2026

| Capability | Evidence | What remains unproved |
| --- | --- | --- |
| GitHub account connection | Profile read matched `jlhogarth`; the connected dispatch path produced [GCI run 44423725042](https://github.com/jlhogarth/CoMind/actions/runs/44423725042). | The next action's connection, scope and authorization must be rechecked. |
| Google Drive connected account | Profile read matched Joseph; metadata for the [isolated Test Doc](https://docs.google.com/document/d/1dJEOjmLPm9gdw8xsVF8J_dyPK0HDx5N5RmW0ID42cnE/edit) was read on November 19. Human ownership and two named service-account writer entries were visible in metadata. | This owner-side metadata read is not a fresh write test or a general Google Cloud grant. |
| Gmail, Calendar and Contacts | Each connected profile read matched Joseph on November 19. | Profile reads do not prove every read, write or administrative action. |
| GCI Test runner | [Preflight 44423621524](https://github.com/jlhogarth/CoMind/actions/runs/44423621524), [live 44423725042](https://github.com/jlhogarth/CoMind/actions/runs/44423725042), and [restart 44451778789](https://github.com/jlhogarth/CoMind/actions/runs/44451778789), with independent restricted-Doc readback recorded in [PR #545](https://github.com/jlhogarth/CoMind/pull/545). | These runs do not prove the private Site's own dispatch capability or general IAM administration. |
| Google Cloud administrator via ChatGPT | No direct Google Cloud management connector was available in the current tool inventory; a browser session may support an individually authenticated action. | Direct Cloud IAM/API administration by this agent is NOT VERIFIED. |
| Private Bridge Site dispatch | The Site displayed a missing dispatch credential; an unused broad, nonexpiring GitHub PAT was not installed. [PR #545 checkpoint](https://github.com/jlhogarth/CoMind/pull/545). | Site-originated dispatch is BLOCKED. Existing GitHub connector dispatch remains the Test path. |

The Console displays these as dated evidence. Its initial CIG-001 `ACTIVE` entries are explicitly historical. A displayed proof never acts as a runtime token, permission check, or approval.

## Per-action operating preflight

1. Identify the exact service, account, resource, operation, environment and existing lane authority. Search the capability inventory and current provider connection state. Do not infer write access from a profile read.
2. For a consequential operation, resolve current RuleBook and L4A controls, provider scope and required human/platform confirmation. Check cost and privacy classification. Use the native connected app when it supports the operation; use CIG-001 for coordinated cross-app work.
3. Execute one bounded action. Read back provider state independently where practical. Record the action and result in the owning lane's issue, PR or RunBook, with timestamp, identity label, exact resource and evidence link, without raw credentials or unnecessary content.
4. On `AUTH_REQUIRED`, `SCOPE_REQUIRED`, `EXPIRED`, `HUMAN_CONFIRMATION_REQUIRED` or `BLOCKED`, checkpoint only the dependent action. Continue implementation, tests and other authorized work. Do not invent a credential or substitute a broader identity silently.
5. Before calling a capability operational, prove the actual action from its intended runtime. A successful owner-side browser or connector action does not prove the deployed Site or agent can do the same thing.

## Runtime identity pattern

Use a distinct identity and action allowlist for each deployed agent or application. Prefer provider-managed OAuth or short-lived federation over copied static keys. The GCI Test runner already uses restricted GitHub-to-Google federation and a dedicated service account; keep its Test document/session allowlist and default-off dispatch. A future Site dispatcher should use a CoMind-repository-limited GitHub identity stored server-side, then prove its own read-only preflight before one live invocation. Do not move a PAT through chat, source files, Console telemetry or a mobile terminal. An unused broad token is not a suitable shortcut.

## Recovery and next increments

- Keep GCI-001 #544 / PR #545 as the only Gemini Bridge implementation lane. Finish its private Site credential and Site-originated proof there, without retesting a completed exchange merely to check access.
- Build a Google Cloud management adapter only after confirming the account, supported connector/custom-app entitlement, required OAuth scopes and secure refresh path. A signed-in Cloud Console remains a per-action fallback, not a claim of persistent machine access.
- Replace dated Console observations with live provider checks only when the Console has a verified server-side connection to the source and a protected operator audience. Never put provider credentials or administrative action endpoints in public browser code.
- Review account and agent identities separately. Joseph's connected account is a development operator path; each runtime identity needs its own grant, Test proof, rotation/recovery, and audit trail. Production activation is a separate authority gate.

No new paid service, credential, IAM binding, secret or Production deployment was created in CIG-002.

## November 29, 2026 authentication work

CIG-002 [#564](https://github.com/jlhogarth/CoMind/issues/564) and [draft PR #565](https://github.com/jlhogarth/CoMind/pull/565) own authentication-route readiness, evidence, and recovery. The Operator Console catalog covers 13 provider and application groups. Product, workload, and provider changes belong to the existing owner lanes.

| Work order | Existing owner | Exit evidence |
| --- | --- | --- |
| 1. Stable mobile CoMind Test sign-in | [GER-005B #584](https://github.com/jlhogarth/CoMind/issues/584), [DEP-C01 #297](https://github.com/jlhogarth/CoMind/issues/297), [WEB-001 #542](https://github.com/jlhogarth/CoMind/issues/542) | Establish a protected Test origin and exact callback. For Google, use Supabase-managed OAuth with PKCE and verify existing subject binding before consent. An iPhone session must survive reload, with logout and wrong-account denial read back. Preserve the existing password fallback if approved for the Test surface. |
| 2. GitHub workload access | [CIG-002 #564](https://github.com/jlhogarth/CoMind/issues/564) and [GCI-001 #544](https://github.com/jlhogarth/CoMind/issues/544) | Confirm a dedicated server-side GitHub App credential with only the CoMind repository, then exercise the exact action permitted in the runtime. Prove fresh token issuance and a safe outcome when access is revoked. |
| 3. Workspace and Google Cloud | [WSA-001 #166](https://github.com/jlhogarth/CoMind/issues/166), [DRB-004 #555](https://github.com/jlhogarth/CoMind/issues/555), [DFG-002 #562](https://github.com/jlhogarth/CoMind/issues/562), [GCI-001 #544](https://github.com/jlhogarth/CoMind/issues/544) | Use per-app user consent for personal resources. Reuse Workload Identity Federation for jobs and check IAM and file ACL from the real worker. Exercise each enabled Google app on isolated resources. |
| 4. Connect ChatGPT to CoMind | [NCAP-001 #590](https://github.com/jlhogarth/CoMind/issues/590) with CIG-002 | Select an existing authorization server only after confirming OAuth resource binding and client registration compatibility. Prove user linking with one read-only tool, mismatch denial, refresh, revocation and reconnect in the actual ChatGPT client. Consumer account sign-in stays under OpenAI. |
| 5. OpenAI API and other unattended services | [NCAP-001 #590](https://github.com/jlhogarth/CoMind/issues/590), [RSE-001 #586](https://github.com/jlhogarth/CoMind/issues/586), [AED recovery #598](https://github.com/jlhogarth/CoMind/issues/598) and each route owner | Prefer narrowly scoped Test workload identities. Prove auth and token renewal separately from funded model dispatch. Every claim of live automation must satisfy the AED recovery registry for that route. |

### Provider constraints checked

- Supabase documents exact redirect allowlisting and the PKCE code exchange for Google. Request identity-only permissions in the sign-in flow. Obtain a separate Google authorization only for a Workspace operation that needs it. [Supabase Google sign-in](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- Google issues seven-day refresh tokens for external apps in Testing when requesting more than basic identity scopes. Plan the eligible consent-screen configuration and verification before using a delegated user refresh token for ongoing operations. Google Drive service accounts cannot own files. Use a file grant for existing resources or an eligible shared drive or appropriate user delegation for new ownership. [Google token lifecycle](https://developers.google.com/identity/protocols/oauth2) · [Workload federation](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines) · [Drive ownership limits](https://developers.google.com/workspace/drive/api/guides/folder)
- ChatGPT can link a user to a protected MCP resource using authorization code and PKCE. Validate the exact resource claim, supported client registration and token auth at the provider before a live link. OpenAI documents separate GitHub Actions workload federation for API service accounts. Eligibility, project mapping and funding for CoMind remain to be verified in NCAP. [ChatGPT plugin authentication](https://developers.openai.com/plugins/build/auth) · [OpenAI API federation](https://developers.openai.com/api/docs/guides/workload-identity-federation/github-actions)

### GitHub workload preflight

From `apps/operator-console` with Node 24 and locked dependencies installed, run:

```sh
node --import tsx scripts/check-github-installation.ts
```

The intended Test runtime supplies `COMIND_GITHUB_INSTALLATION_TOKEN` from its credential provider. The check issues one read-only request to GitHub's installation repository endpoint, rejects redirects, accepts only the exact CoMind repository by immutable ID and name, and rejects multi-repository credentials. It emits a single result and exits nonzero on every outcome except verified repository access. It does not dispatch workflows, inspect write permissions, renew a token, or record provider response data. Verify the required action permission separately. [GitHub installation API](https://docs.github.com/en/rest/apps/installations?apiVersion=2022-11-28#list-repositories-accessible-to-the-app-installation)

The existing connected GitHub installation listing contained CoMind with repository selection reported as all repositories. That connector remains an operator path under its existing controls. It is not the credential to install in an unattended runtime. The new preflight's no-credential execution returned `AUTH_REQUIRED`; positive and negative provider responses were covered by fixtures. Operator Console CI runs the check with the same-repository job identity and its existing read-only grant. A successful CI step proves that job route only. The external Site runtime still needs its own credential and acceptance.

### Protected Console access evidence

The Vercel deployment list reported the GER-005B preview as READY at source commit `d34d2e2327b7123d7273e15ec18d90b2db095675`. The Vercel alias record pointed to the same older deployment. Independent unsigned HTTP read of the deployment and branch alias returned 302. The alias redirected to Vercel sign-in. The Git branch readback was `3dbd98b2fb9bfd956f0c5ee2c4016225de94427a`. GER-005B must confirm the precise callback, current protected deployment and a genuine signed subject session before accepting it. No preview share link, provider credential, access rule or account grant was created here.

GOV-001 T1 applies to the reversible Console projection, the read-only helper and its fixture tests. Provider and durable authority reads used the existing connected operator identity. No provider identity or cost changed. The helper performs a single read with a five-second timeout and inherits RuleBook and lane authority for any later action. Revert the CIG-002 branch diff to remove the local changes. Record each provider acceptance separately in the Development RunBook and the AED recovery registry.
