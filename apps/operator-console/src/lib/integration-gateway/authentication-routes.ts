interface AuthenticationRoute {
  service: string;
  identity: string;
  connection: string;
  acceptance: string;
  recovery: string;
}

export const authenticationRoutes: readonly AuthenticationRoute[] = [
  {
    service: "CoMind Operator Console and PRISM",
    identity: "Operator or signed Test subject",
    connection: "CoMind sign-in using Supabase Auth on a stable protected Test origin. Evaluate Google OIDC with PKCE and explicit subject binding.",
    acceptance: "Sign in on iPhone, reload, sign out, and confirm the wrong account and an unauthenticated session cannot reach protected data.",
    recovery: "Keep the same Test URL and approved fallback; preserve sign-in and consent as separate actions.",
  },
  {
    service: "CoMind HQ and other owned sites",
    identity: "Visitor, operator, or workload",
    connection: "Keep public content open. Protect private routes with the existing Cloudflare Access and CoMind authorization controls.",
    acceptance: "Verify public access and independent denial of unapproved private browser and service requests.",
    recovery: "Check the exact Access policy and application session separately.",
  },
  {
    service: "GitHub, Actions, CLI, and Codespaces",
    identity: "GitHub user, Actions job, or GitHub App installation",
    connection: "Use the existing user connection for development. Use job-scoped GITHUB_TOKEN inside Actions and a CoMind-only App installation for external jobs when needed.",
    acceptance: "Read the exact repository as the installation and prove each required permission from the intended workflow separately.",
    recovery: "Renew through GitHub and verify the install and repository selection before resuming. Keep interactive Codespaces separate.",
  },
  {
    service: "Google account and Workspace",
    identity: "Joseph's Google account with per-app consent",
    connection: "Reuse connected apps. For custom workflows, request only the Google API scopes needed for Drive, Docs, Sheets, Slides, Gmail, Calendar, Contacts, Chat, Tasks, or Forms.",
    acceptance: "Exercise each enabled app against a designated Test target. Check granted scopes, refresh after restart, and revocation.",
    recovery: "Guide reauthorization for the affected app and scope only. Preserve pending work until its access is recovered.",
  },
  {
    service: "Google Cloud, Gemini, and scheduled Drive access",
    identity: "Separate Google Cloud service account per workflow",
    connection: "Reuse GitHub-to-Google Workload Identity Federation. Scope IAM to the workflow and Drive access to the intended Test files.",
    acceptance: "Prove intended workflow identity, positive Test-file access, unrelated-file denial, and renewal after restart.",
    recovery: "Inspect project, IAM federation, and the Drive file grant independently before retrying. Keep Gemini charges in the owning lane.",
  },
  {
    service: "ChatGPT account",
    identity: "Joseph's OpenAI account",
    connection: "Use the supported OpenAI sign-in and passkey experience where available.",
    acceptance: "Verify the chosen account and a successful iPhone sign-in or recovery from a fresh browser session.",
    recovery: "Open the provider sign-in directly and checkpoint any dependent work pending the required account action.",
  },
  {
    service: "ChatGPT access to CoMind",
    identity: "Joseph's explicitly linked CoMind account",
    connection: "Use a protected CoMind MCP resource with OAuth authorization code and PKCE and a read-only first tool.",
    acceptance: "Verify exact issuer, resource, audience, scopes, subject, cross-account denial, refresh, and revoke using the actual ChatGPT client.",
    recovery: "Reconnect only the CoMind app grant. Resume the affected tool after fresh readback.",
  },
  {
    service: "OpenAI API",
    identity: "CoMind Test project service account",
    connection: "Evaluate OpenAI workload federation for an eligible Test workflow. Use the NCAP funding and admission gates before any paid dispatch.",
    acceptance: "Prove project binding, allowed and denied requests, and token renewal independently from model billing.",
    recovery: "Refresh the workload credential or repair the mapping; reconcile a previously dispatched operation before resubmitting it.",
  },
  {
    service: "Supabase and PostgreSQL",
    identity: "Application subject, dedicated database role, or management operator",
    connection: "Reuse Supabase Auth and row policies for app users, scoped database roles for jobs, and the existing management connection for administration.",
    acceptance: "Verify separate Test credentials and exact grants for each route. Read as the actual subject and check unrelated-row denial.",
    recovery: "Identify the affected management, user-session, or database-login path and recheck only that grant.",
  },
  {
    service: "Cloudflare and Vercel",
    identity: "Operator or environment-scoped deployment workload",
    connection: "Use provider sign-in for people. Use scoped Cloudflare API credentials or Access service authentication and supported Vercel project or workload authentication for machines.",
    acceptance: "Prove protected Test preview access and cross-environment denial; distinguish deployment access from application login.",
    recovery: "Renew the affected provider credential or recover the Test alias while keeping the validated callback origin stable.",
  },
  {
    service: "Railway and Temporal",
    identity: "Operator, Test deployer, or Test worker",
    connection: "Use Railway's Test environment project token for supported deployment actions and scoped Temporal namespace credentials for the worker.",
    acceptance: "Restart the worker, reauthenticate without a browser, and verify the intended Test namespace and durable receipt.",
    recovery: "Reconcile the deployed service and workflow state, then renew only the affected workload credential.",
  },
  {
    service: "Composio and optional providers",
    identity: "Approved account or narrowly scoped service identity",
    connection: "Reuse CIG-001 managed connections for approved operations. Keep Gamma and other provider credentials and spend controls in their owning lanes.",
    acceptance: "Check the exact provider resource, operation and account, then independently verify the result from the intended runtime.",
    recovery: "Reauthorize only the affected connection and continue dependency-independent work.",
  },
  {
    service: "Private Gemini Bridge Site",
    identity: "Owner-private Site runtime",
    connection: "Give the Site its own repository-limited server-side dispatch identity when verified and authorized.",
    acceptance: "Prove a Site-originated read-only preflight and then one bounded Test dispatch through the owning GCI lane.",
    recovery: "Continue with the connected GitHub GCI route when the Site integration is blocked.",
  },
];
