import { checkGitHubInstallationAccess } from "../src/lib/integration-gateway/github-installation";

async function main() {
  const result = await checkGitHubInstallationAccess(process.env.COMIND_GITHUB_INSTALLATION_TOKEN);
  process.stdout.write(JSON.stringify({
    check: "github-installation-repository-access",
    repository: "jlhogarth/CoMind",
    result,
  }) + "\n");
  process.exitCode = result === "REPOSITORY_ACCESS_VERIFIED" ? 0 : 1;
}

void main();
