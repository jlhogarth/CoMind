const COMIND_REPOSITORY_ID = 1028814081;
const COMIND_REPOSITORY = "jlhogarth/CoMind";
const REPOSITORIES_URL = "https://api.github.com/installation/repositories?per_page=2";

export type GitHubInstallationCheck =
  | "REPOSITORY_ACCESS_VERIFIED"
  | "AUTH_REQUIRED"
  | "SCOPE_REQUIRED"
  | "SCOPE_TOO_BROAD"
  | "RATE_LIMITED"
  | "UNAVAILABLE";

export async function checkGitHubInstallationAccess(
  installationToken: string | undefined,
  request: typeof fetch = fetch,
): Promise<GitHubInstallationCheck> {
  const token = installationToken?.trim();
  if (!token) return "AUTH_REQUIRED";

  try {
    const response = await request(REPOSITORIES_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });

    if (response.status === 401) return "AUTH_REQUIRED";
    if (response.status === 429 || (response.status === 403 &&
        (response.headers.has("retry-after") || response.headers.get("x-ratelimit-remaining") === "0"))) {
      return "RATE_LIMITED";
    }
    if (response.status === 403 || response.status === 404) return "SCOPE_REQUIRED";
    if (!response.ok) return "UNAVAILABLE";

    const result: unknown = await response.json();
    if (!result || typeof result !== "object" ||
        !("repositories" in result) || !Array.isArray(result.repositories) ||
        !("total_count" in result) || typeof result.total_count !== "number" ||
        !Number.isSafeInteger(result.total_count) || result.total_count < 0 ||
        result.repositories.length !== Math.min(result.total_count, 2)) {
      return "UNAVAILABLE";
    }

    if (result.total_count > 1) return "SCOPE_TOO_BROAD";

    const repository: unknown = result.repositories[0];
    if (repository && typeof repository === "object" &&
        "id" in repository && repository.id === COMIND_REPOSITORY_ID &&
        "full_name" in repository && repository.full_name === COMIND_REPOSITORY) {
      return "REPOSITORY_ACCESS_VERIFIED";
    }
    return "SCOPE_REQUIRED";
  } catch {
    return "UNAVAILABLE";
  }
}
