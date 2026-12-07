import { pathToFileURL } from 'node:url';
import OpenAI from 'openai';

const repo = 'jlhogarth/CoMind';
const ref = 'refs/heads/issue-590-ncap-credit-funding-preflight';
const workflow = `${repo}/.github/workflows/openai-api-key-readiness.yml@${ref}`;
const audience = 'https://api.openai.com/v1';
const model = 'gpt-6-luna';
const tokenExchange = 'https://auth.openai.com/oauth/token';
const modelMetadata = `${audience}/models/${model}`;

export function createNcapWorkloadClient(environment, { transport = fetch, canary = false } = {}) {
  const {
    GITHUB_EVENT_NAME: event,
    GITHUB_REPOSITORY: repository,
    GITHUB_REF: jobRef,
    GITHUB_WORKFLOW_REF: jobWorkflow,
    ACTIONS_ID_TOKEN_REQUEST_URL: requestUrl,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: requestToken,
    OPENAI_IDENTITY_PROVIDER_ID: identityProviderId,
    OPENAI_SERVICE_ACCOUNT_ID: serviceAccountId,
    OPENAI_NCAP_TEST_PROJECT_ID: project,
  } = environment;
  if (event !== 'workflow_dispatch' || repository !== repo || jobRef !== ref || jobWorkflow !== workflow) {
    throw new Error('NCAP identity verification requires the manually dispatched Test workflow');
  }
  if (!requestUrl || !requestToken || !identityProviderId || !serviceAccountId || !project) {
    throw new Error('NCAP identity verification requires GitHub OIDC and the selected Test mapping');
  }
  const identityUrl = new URL(requestUrl);
  if (identityUrl.protocol !== 'https:' || identityUrl.port || identityUrl.username || identityUrl.password
      || !identityUrl.hostname.endsWith('.actions.githubusercontent.com')) {
    throw new Error('NCAP identity provider URL is outside GitHub Actions');
  }
  identityUrl.searchParams.set('audience', audience);

  // SDK auth refresh can repeat a 401 even with maxRetries=0. Count attempted
  // network calls before transport so the first error leaves no replay.
  const sent = new Set();
  const responseEndpoint = `${audience}/responses`;
  async function fetchOnce(input, init) {
    const request = new Request(input, { ...init, redirect: 'error' });
    const allowed = request.method === 'GET' && request.url === modelMetadata
      || request.method === 'POST' && request.url === tokenExchange
      || request.method === 'GET' && request.url === identityUrl.href
      || canary && request.method === 'POST' && request.url === responseEndpoint;
    if (!allowed || sent.has(request.url)) {
      throw new Error('NCAP readiness transport denied an unexpected or repeated request');
    }
    sent.add(request.url);
    return transport(request);
  }

  return new OpenAI({
    apiKey: null,
    adminAPIKey: null,
    baseURL: audience,
    organization: null,
    project,
    logLevel: 'off',
    maxRetries: 0,
    timeout: 10000,
    fetch: fetchOnce,
    workloadIdentity: {
      identityProviderId,
      serviceAccountId,
      provider: {
        tokenType: 'id',
        async getToken() {
          const response = await fetchOnce(identityUrl, {
            headers: { authorization: `Bearer ${requestToken}` },
            signal: AbortSignal.timeout(10000),
          });
          if (!response.ok) throw new Error('GitHub refused the OIDC token request');
          const { value } = await response.json();
          if (typeof value !== 'string' || !value) throw new Error('GitHub returned no OIDC token');
          return value;
        },
      },
    },
  });
}

export async function verifyNcapWorkloadIdentity(environment, transport = fetch) {
  const client = createNcapWorkloadClient(environment, { transport });
  const response = await client.models.retrieve(model);
  if (response.id !== model) throw new Error('NCAP Test model identity did not match');
  return response.id;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const availableModel = await verifyNcapWorkloadIdentity(process.env);
    console.log(`NCAP Test workload identity can read model ${availableModel}. No inference or token counting.`);
  } catch (error) {
    // Exception messages from auth services may contain sensitive response data.
    const status = Number.isInteger(error?.status) ? ` (HTTP ${error.status})` : '';
    console.error(`NCAP Test workload identity verification failed${status}.`);
    process.exitCode = 1;
  }
}
