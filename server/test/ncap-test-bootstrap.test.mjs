import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { bindSingleTest, singleTestCounter } from '../dist/providers/ncap-test-bootstrap.js';

const revision = process.env.GITHUB_SHA ?? 'a'.repeat(40);
const scope = {
  proposalId:randomUUID(),bindingId:randomUUID(),conversationId:randomUUID(),
  apiOrganizationId:'synthetic-org',apiProjectId:'synthetic-project',revision,
};
const envelope = {
  provider:'openai', requested_model:'gpt-6-luna', execution_role:'root',
  processing_mode:'standard', attempt_number:1, max_retries:0,
};

test('only the signed Test role and first attempt can read funding', async () => {
  let reads = 0;
  const bound = bindSingleTest(async (_, args) => {
    reads++;
    assert.deepEqual(args,[scope.proposalId,scope.bindingId,scope.conversationId,
      scope.apiOrganizationId,scope.apiProjectId,'github:commit:'+revision]);
    return { rows:[{eligible:true}] };
  },scope);
  for (const change of [{execution_role:'draft'},{execution_role:'verifier'},{execution_role:'repair'},
    {max_retries:1},{attempt_number:2},{requested_model:'other'},{processing_mode:'batch'}]) {
    await assert.rejects(bound.fundingPreflight.checkFunding({...envelope,...change}), /authority/);
  }
  assert.equal(reads,0);
  await bound.fundingPreflight.checkFunding(envelope);
  assert.equal(reads,1);
});

test('no cached approval across reservation and no ambiguous authority', async () => {
  const cases = [[{eligible:true}],[],[{eligible:false}],[{eligible:true},{eligible:true}],[{eligible:'true'}]];
  const { fundingPreflight } = bindSingleTest(async () => ({ rows:cases.shift() }),scope);
  await fundingPreflight.checkFunding(envelope);
  for(let i=0;i<4;i++) await assert.rejects(fundingPreflight.checkFunding(envelope), /unavailable/);
  assert.equal(cases.length,0);
});

test('the offline upper bound rejects other history and output expansion', async () => {
  const request = {input:[{role:'user',content:'Reply with the word READY.'}],store:false,max_output_tokens:64};
  assert.equal(await singleTestCounter.countInputTokens({request}),1000);
  for (const change of [{store:true},{max_output_tokens:65},{input:[...request.input,...request.input]},
    {input:[{role:'user',content:'another prompt'}]}]) {
    await assert.rejects(singleTestCounter.countInputTokens({request:{...request,...change}}), /prompt/);
  }
});

test('standard bootstrap refuses incomplete configuration, other conversations and non-Test runtimes', async t => {
  Object.assign(process.env,{
    DATABASE_URL:'postgres://localhost/comind_ci', NODE_ENV:'test',
    ASSISTANT_PROVIDER:'openai', OPENAI_API_KEY:'synthetic-test-only', ASSISTANT_QUALITY_GATE:'disabled',
    OPENAI_PAID_API_BINDING_ID:scope.bindingId, OPENAI_PAID_API_PROPOSAL_ID:scope.proposalId,
    OPENAI_MAX_OUTPUT_TOKENS:'64', OPENAI_MAX_RETRIES:'0', OPENAI_REASONING_EFFORT:'none',
    OPENAI_MODEL:'gpt-6-luna', NCAP_TEST_ADMISSION:'single', NCAP_TEST_REVISION:revision,
    NCAP_TEST_ORGANIZATION_ID:scope.apiOrganizationId,NCAP_TEST_PROJECT_ID:scope.apiProjectId,
    NCAP_TEST_CONVERSATION_ID:scope.conversationId,
  });
  const {createServerAssistantProvider} = await import('../dist/assistant-provider.js');
  const {env} = await import('../dist/env.js');
  const transport = t.mock.method(globalThis,'fetch',async () => assert.fail('unexpected transport'));
  const query = t.mock.fn(async () => assert.fail('unexpected database access'));
  const provider = createServerAssistantProvider(query);
  await assert.rejects(provider.generateResponse({conversationId:randomUUID(),messages:[]}), /Outside Test/);
  for(const field of ['NCAP_TEST_PROJECT_ID','NCAP_TEST_ORGANIZATION_ID','NCAP_TEST_CONVERSATION_ID','NCAP_TEST_REVISION']) {
    const old = env[field];
    try { env[field]=undefined; assert.throws(()=>createServerAssistantProvider(query),/configuration/); }
    finally { env[field]=old; }
  }
  process.env.NODE_ENV='production';
  assert.throws(()=>createServerAssistantProvider(query),/configuration/);
  assert.equal(query.mock.callCount(),0);
  assert.equal(transport.mock.callCount(),0);
});
