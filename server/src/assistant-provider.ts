import OpenAI from 'openai';
import { bindSingleTest, singleTestCounter } from './providers/ncap-test-bootstrap.js';
import { AssistantProvider } from './assistant.js';
import { MeteredQualityGateProvider } from './assistant-quality-gate.js';
import {
  ProviderBackedQualityRepairer,
  ProviderBackedQualityVerifier,
} from './assistant-quality-provider.js';
import { ConversationLockRunner, QueryFunction, query, withConversationLock } from './db.js';
import { env } from './env.js';
import { CurrentRuntimePaidApiLedger } from './providers/current-runtime-paid-api-ledger.js';
import { CurrentRuntimeProviderBudgetAuthority } from './providers/current-runtime-provider-budget-authority.js';
import { GovernedOpenAIAssistantProvider } from './providers/governed-openai-assistant.js';
import {
  OpenAIAssistantProviderOptions,
  OpenAIInputTokenCounter,
  OpenAIResponsesClient,
  openAIClientOptions,
} from './providers/openai.js';
import { OpenAIInputTokensClient } from './providers/openai-execution.js';
import { nativeCredentialDigest, withNativeTestBinding } from './providers/ncap-native-runtime.js';
import { ProviderExecutionRole } from './providers/provider-execution-envelope.js';

import type {
  GovernedProviderFundingPreflight, GovernedProviderAtomicAdmission,
} from './providers/governed-provider-execution.js';

export interface RuntimeAdmission {
  readonly testScope?: ReturnType<typeof bindSingleTest>['testScope'];
  readonly fundingPreflight: GovernedProviderFundingPreflight;
  readonly atomicAdmission: GovernedProviderAtomicAdmission;
}

type BindAdmission = (scope: Readonly<{
  bindingId: string;
  proposalId: string;
  executionRole: ProviderExecutionRole;
  model: string;
}>) => RuntimeAdmission;

interface GovernedProviderFactoryInput {
  readonly queryFn: QueryFunction;
  readonly executionRole: ProviderExecutionRole;
  readonly maxOutputTokens: number;
}

export interface ConfiguredAssistantProviderDependencies {
  readonly queryFn?: QueryFunction;
  // Trusted server bootstrap only. Never resolve funding from a chat request.
  readonly bindAdmission?: BindAdmission;
  readonly governedProviderFactory?: (
    input: GovernedProviderFactoryInput
  ) => AssistantProvider;
}

function requiredRuntimeAuthorityId(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(`${name} is required for governed assistant execution`);
  }
  return value;
}

function providerOptions(
  executionRole: ProviderExecutionRole,
  maxOutputTokens: number
): OpenAIAssistantProviderOptions {
  return {
    model: env.OPENAI_MODEL,
    processingMode: 'standard',
    executionRole,
    reasoningEffort: env.OPENAI_REASONING_EFFORT,
    maxOutputTokens,
    timeoutMs: env.OPENAI_TIMEOUT_MS,
    maxRetries: env.OPENAI_MAX_RETRIES,
  };
}

function createCurrentRuntimeGovernedOpenAIProvider(
  input: GovernedProviderFactoryInput,
  bindAdmission?: BindAdmission
): AssistantProvider {
  const apiKey = requiredRuntimeAuthorityId(env.OPENAI_API_KEY, 'OPENAI_API_KEY');
  const bindingId = requiredRuntimeAuthorityId(
    env.OPENAI_PAID_API_BINDING_ID,
    'OPENAI_PAID_API_BINDING_ID'
  );
  const proposalId = requiredRuntimeAuthorityId(
    env.OPENAI_PAID_API_PROPOSAL_ID,
    'OPENAI_PAID_API_PROPOSAL_ID'
  );
  const options = providerOptions(input.executionRole, input.maxOutputTokens);
  if (options.maxRetries !== 0) {
    throw new Error('Governed assistant execution requires OPENAI_MAX_RETRIES=0');
  }

  const bound = bindAdmission?.(Object.freeze({
    bindingId, proposalId, executionRole: input.executionRole, model: env.OPENAI_MODEL,
  }));
  if (bindAdmission && (
    typeof bound?.fundingPreflight?.checkFunding !== 'function' ||
    typeof bound.atomicAdmission?.admit !== 'function' ||
    typeof bound.atomicAdmission.claimDispatch !== 'function' ||
    typeof bound.atomicAdmission.markUncertain !== 'function'
  )) throw new Error('Incomplete runtime admission authority');

  const testScope = bound?.testScope;
  const client = new OpenAI({
    ...openAIClientOptions(apiKey, options),
    ...(testScope ? {
      baseURL: 'https://api.openai.com/v1',
      organization: testScope.apiOrganizationId,
      project: testScope.apiProjectId,
      fetchOptions: { redirect: 'error' as const },
    } : {}),
  });
  return new GovernedOpenAIAssistantProvider(
    {
      queryFn: input.queryFn,
      responses: client.responses as unknown as OpenAIResponsesClient,
      inputTokenCounter: testScope ? singleTestCounter : new OpenAIInputTokenCounter(
        client.responses.inputTokens as unknown as OpenAIInputTokensClient
      ),
      ...(bound ? {
        fundingPreflight: bound.fundingPreflight,
        atomicAdmission: bound.atomicAdmission,
      } : {
        budgetAuthority: new CurrentRuntimeProviderBudgetAuthority(input.queryFn, bindingId),
        paidExecutionLedger: new CurrentRuntimePaidApiLedger(input.queryFn, {
          proposalId,
          bindingId,
        }),
      }),
    },
    options
  );
}

function governedOpenAIProvider(
  dependencies: Required<Omit<ConfiguredAssistantProviderDependencies, 'bindAdmission'>>,
  executionRole: ProviderExecutionRole,
  maxOutputTokens = env.OPENAI_MAX_OUTPUT_TOKENS
): AssistantProvider {
  return dependencies.governedProviderFactory({
    queryFn: dependencies.queryFn,
    executionRole,
    maxOutputTokens,
  });
}

export function createConfiguredAssistantProvider(
  input: ConfiguredAssistantProviderDependencies = {}
): AssistantProvider | null {
  if (env.ASSISTANT_PROVIDER === 'disabled') return null;

  if (input.bindAdmission && input.governedProviderFactory) {
    throw new Error('Cannot override the governed factory with bound admission');
  }
  const dependencies: Required<Omit<ConfiguredAssistantProviderDependencies, 'bindAdmission'>> = {
    queryFn: input.queryFn ?? query,
    governedProviderFactory:
      input.governedProviderFactory ?? (scope => createCurrentRuntimeGovernedOpenAIProvider(scope, input.bindAdmission)),
  };

  if (env.ASSISTANT_QUALITY_GATE === 'disabled') {
    return governedOpenAIProvider(dependencies, 'root');
  }

  const draftProvider = governedOpenAIProvider(dependencies, 'draft');
  const verifierProvider = governedOpenAIProvider(
    dependencies,
    'verifier',
    env.ASSISTANT_QUALITY_VERIFIER_MAX_OUTPUT_TOKENS
  );
  const repairProvider = governedOpenAIProvider(dependencies, 'repair');

  return new MeteredQualityGateProvider(
    draftProvider,
    new ProviderBackedQualityVerifier(verifierProvider),
    new ProviderBackedQualityRepairer(repairProvider),
    {
      verifierFailureFallback: env.ASSISTANT_QUALITY_VERIFIER_FAILURE_FALLBACK,
    }
  );
}
// Only trusted startup settings can opt into the single-response Test path.
// Missing authority preserves the existing unbound, fail-closed default.
export function createServerAssistantProvider(
  queryFn: QueryFunction,
  nativeLock: ConversationLockRunner = withConversationLock
): AssistantProvider | null {
  if (env.ASSISTANT_PROVIDER === 'disabled' || env.NCAP_TEST_ADMISSION === 'disabled') {
    return createConfiguredAssistantProvider({ queryFn });
  }
  const conversationId = env.NCAP_TEST_CONVERSATION_ID;
  const apiOrganizationId = env.NCAP_TEST_ORGANIZATION_ID;
  const apiProjectId = env.NCAP_TEST_PROJECT_ID;
  const revision = env.NCAP_TEST_REVISION;
  if (process.env.NODE_ENV !== 'test' || !conversationId || !apiOrganizationId ||
      !apiProjectId || !revision || env.ASSISTANT_QUALITY_GATE !== 'disabled' ||
      env.OPENAI_MODEL !== 'gpt-6-luna' || env.OPENAI_MAX_OUTPUT_TOKENS !== 64 ||
      env.OPENAI_REASONING_EFFORT !== 'none' || env.OPENAI_MAX_RETRIES !== 0 ||
      (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== revision)) {
    throw new Error('Incomplete or conflicting NCAP Test configuration');
  }
  if (env.NCAP_TEST_ADMISSION === 'native') {
    const options = providerOptions('root', env.OPENAI_MAX_OUTPUT_TOKENS);
    const apiKey = requiredRuntimeAuthorityId(env.OPENAI_API_KEY, 'OPENAI_API_KEY');
    const scope = Object.freeze({
      conversationId, apiOrganizationId, apiProjectId, revision,
      bindingId: requiredRuntimeAuthorityId(env.OPENAI_PAID_API_BINDING_ID, 'OPENAI_PAID_API_BINDING_ID'),
      proposalId: requiredRuntimeAuthorityId(env.OPENAI_PAID_API_PROPOSAL_ID, 'OPENAI_PAID_API_PROPOSAL_ID'),
      credentialDigest: nativeCredentialDigest(apiKey),
    });
    const client = new OpenAI({
      ...openAIClientOptions(apiKey, options),
      baseURL: 'https://api.openai.com/v1',
      organization: apiOrganizationId,
      project: apiProjectId,
      fetchOptions: { redirect: 'error' },
    });
    return {
      // The assistant route's canonical generation claim also covers this provider.
      name: 'openai-governed',
      generateResponse(request, observer) {
        return withNativeTestBinding(nativeLock, {
          listItems: id => client.conversations.items.list(id, { order: 'asc', limit: 100 }),
        }, scope, request, (lockedQuery, binding, fundingPreflight, atomicAdmission) =>
          new GovernedOpenAIAssistantProvider({
            queryFn: lockedQuery,
            responses: client.responses as unknown as OpenAIResponsesClient,
            inputTokenCounter: new OpenAIInputTokenCounter(
              client.responses.inputTokens as unknown as OpenAIInputTokensClient
            ),
            fundingPreflight,
            atomicAdmission,
            nativeConversationTestBinding: binding,
          }, options).generateResponse(request, observer));
      },
    };
  }
  const provider = createConfiguredAssistantProvider({
    queryFn,
    bindAdmission({ bindingId, proposalId, executionRole }) {
      if (executionRole !== 'root') throw new Error('Single Test requires the root role');
      return bindSingleTest(queryFn, Object.freeze({
        bindingId, proposalId, conversationId, apiOrganizationId, apiProjectId, revision,
      }));
    },
  });
  if (!provider) throw new Error('Single Test provider unavailable');
  return {
    name: provider.name,
    async generateResponse(request, observer) {
      if (request.conversationId !== conversationId) throw new Error('Outside Test conversation');
      return provider.generateResponse(request, observer);
    },
  };
}
