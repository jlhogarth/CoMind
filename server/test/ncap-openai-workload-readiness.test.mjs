import assert from 'node:assert/strict';
import test from 'node:test';
import { createNcapWorkloadClient, verifyNcapWorkloadIdentity } from '../scripts/ncap-openai-workload-readiness.mjs';

const ref = 'refs/heads/issue-590-ncap-credit-funding-preflight';
const fixture = {
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REPOSITORY: 'jlhogarth/CoMind',
  GITHUB_REF: ref,
  GITHUB_WORKFLOW_REF: `jlhogarth/CoMind/.github/workflows/openai-api-key-readiness.yml@${ref}`,
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://pipelines.actions.githubusercontent.com/example?job=synthetic',
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'synthetic-request-token',
  OPENAI_IDENTITY_PROVIDER_ID: 'synthetic-provider',
  OPENAI_SERVICE_ACCOUNT_ID: 'synthetic-service-account',
  OPENAI_NCAP_TEST_PROJECT_ID: 'synthetic-test-project',
};

function fakeTransport(modelStatus = 200) {
  const requests = [];
  return {
    requests,
    async fetch(request) {
      const url = new URL(request.url);
      requests.push([request.method, url.origin + url.pathname]);
      assert.equal(request.redirect, 'error');
      if (url.hostname === 'pipelines.actions.githubusercontent.com') {
        assert.equal(url.searchParams.get('audience'), 'https://api.openai.com/v1');
        assert.equal(request.headers.get('authorization'), 'Bearer synthetic-request-token');
        return Response.json({ value: 'synthetic-subject-token' });
      }
      if (url.hostname === 'auth.openai.com') {
        const body = await request.json();
        assert.equal(body.subject_token, 'synthetic-subject-token');
        assert.equal(body.service_account_id, fixture.OPENAI_SERVICE_ACCOUNT_ID);
        assert.equal(body.identity_provider_id, fixture.OPENAI_IDENTITY_PROVIDER_ID);
        return Response.json({ access_token: 'synthetic-access-token', expires_in: 600 });
      }
      assert.equal(request.headers.get('authorization'), 'Bearer synthetic-access-token');
      assert.equal(request.headers.get('openai-project'), fixture.OPENAI_NCAP_TEST_PROJECT_ID);
      return Response.json(
        modelStatus === 200 ? { id: 'gpt-6-luna' } : { error: { message: 'Synthetic denial' } },
        { status: modelStatus }
      );
    },
  };
}

const expectedRequests = [
  ['GET', 'https://pipelines.actions.githubusercontent.com/example'],
  ['POST', 'https://auth.openai.com/oauth/token'],
  ['GET', 'https://api.openai.com/v1/models/gpt-6-luna'],
];

test('NCAP federation verifies only model metadata through the SDK', async () => {
  const mock = fakeTransport();
  assert.equal(await verifyNcapWorkloadIdentity(fixture, mock.fetch), 'gpt-6-luna');
  assert.deepEqual(mock.requests, expectedRequests);
});

test('NCAP federation stops before any call for a mismatched workflow or issuer endpoint', async () => {
  const mock = fakeTransport();
  await assert.rejects(verifyNcapWorkloadIdentity({ ...fixture, GITHUB_REF: 'refs/heads/main' }, mock.fetch));
  await assert.rejects(verifyNcapWorkloadIdentity({
    ...fixture, ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github.example.invalid/oidc',
  }, mock.fetch), /outside GitHub Actions/);
  assert.deepEqual(mock.requests, []);
});

test('NCAP federation blocks SDK authentication refresh after the first rejection', async () => {
  const mock = fakeTransport(401);
  await assert.rejects(verifyNcapWorkloadIdentity(fixture, mock.fetch));
  assert.deepEqual(mock.requests, expectedRequests);
});

test('NCAP Responses transport permits one request only in explicit canary mode', async () => {
  const request = { model: 'gpt-6-luna', input: 'Reply with the word READY.' };
  const read = fakeTransport();
  await assert.rejects(createNcapWorkloadClient(fixture, { transport: read.fetch }).responses.create(request));
  assert.deepEqual(read.requests, expectedRequests.slice(0, 2));

  const live = fakeTransport(401);
  const client = createNcapWorkloadClient(fixture, { transport: live.fetch, canary: true });
  await assert.rejects(client.responses.create(request));
  await assert.rejects(client.responses.create(request));
  assert.deepEqual(live.requests, [
    ...expectedRequests.slice(0, 2),
    ['POST', 'https://api.openai.com/v1/responses'],
  ]);
});
