import { AssistantResponseRequest, ConversationMessage } from '../assistant.js';
import {
  GovernedPaidExecutionLedger,
  GovernedProviderAtomicAdmission,
  GovernedProviderBudgetAuthority,
  GovernedProviderFundingPreflight,
  GovernedProviderExecutionResult,
  executeGovernedProviderExecution,
} from './governed-provider-execution.js';
import {
  ProviderExecutionEnvelope,
  ProviderExecutionRole,
  ProviderInputTokenCounter,
  ProviderInputTokenPreflight,
  assertProviderExecutionEnvelopeIntegrity,
  assertProviderInputTokenPreflight,
  createProviderExecutionEnvelope,
} from './provider-execution-envelope.js';
import {
  RulebookExecutionGovernanceContext,
  RulebookExecutionPreflightEvaluator,
} from './rulebook-execution-preflight.js';
import {
  OpenAIProcessingMode,
  OpenAIProviderExposureQuote,
  quoteOpenAIProviderExposure,
} from './openai-rate-card.js';

export type OpenAIReasoningEffort = 'none' | 'low' | 'medium' | 'high';

export interface OpenAIResponseCreateRequest {
  model: string;
  input: Array<{
    role: 'user' | 'assistant' | 'system';
    content: string;
  }>;
  store: false;
  conversation?: string;
  metadata?: { comind_native_turn: string };
  reasoning: {
    effort: OpenAIReasoningEffort;
  };
  max_output_tokens: number;
}

export type OpenAIResponseStreamingCreateRequest = OpenAIResponseCreateRequest & {
  stream: true;
};

export interface OpenAIExecutionOptions {
  model: string;
  processingMode: OpenAIProcessingMode;
  executionRole: ProviderExecutionRole;
  attemptNumber?: number;
  reasoningEffort: OpenAIReasoningEffort;
  maxOutputTokens: number;
  timeoutMs: number;
  maxRetries: number;
}

export interface OpenAIRulebookExecutionPreflight {
  readonly evaluator: RulebookExecutionPreflightEvaluator;
  readonly governance: RulebookExecutionGovernanceContext;
}

export type OpenAIProviderExecutionEnvelope =
  ProviderExecutionEnvelope<OpenAIResponseCreateRequest>;

export interface OpenAIResponseCreateClient<TResponse> {
  create(request: OpenAIResponseCreateRequest): Promise<TResponse>;
}

export interface OpenAIResponseStreamingClient<TStream> {
  create(request: OpenAIResponseStreamingCreateRequest): Promise<TStream>;
}

type OpenAIStreamEvent = {
  type: string;
  response?: { id: string; status?: string };
};

export interface OpenAIInputTokenCountRequest {
  model: string;
  input: OpenAIResponseCreateRequest['input'];
  reasoning: OpenAIResponseCreateRequest['reasoning'];
  conversation?: string;
}

export interface OpenAIInputTokenCountResponse {
  input_tokens: number;
  object?: string;
}

export interface OpenAIInputTokensClient {
  count(request: OpenAIInputTokenCountRequest): Promise<OpenAIInputTokenCountResponse>;
}

function mapConversationMessage(message: ConversationMessage) {
  if (message.role === 'tool') {
    throw new Error('OpenAI assistant provider does not accept tool-role history when tools are disabled');
  }

  return {
    role: message.role,
    content: message.content,
  } as const;
}

function canonicalModelIdentity(model: string, processingMode: OpenAIProcessingMode) {
  return quoteOpenAIProviderExposure({
    model,
    processing_mode: processingMode,
    max_input_tokens: 0,
    max_output_tokens: 1,
  }).canonical_model;
}

export function buildOpenAIProviderExecutionEnvelope(
  request: AssistantResponseRequest,
  options: OpenAIExecutionOptions,
  native?: { readonly id: string; readonly prefixLength: number }
): OpenAIProviderExecutionEnvelope {
  if (native && (options.executionRole !== 'root' || options.processingMode !== 'standard' ||
      options.reasoningEffort !== 'none' || options.maxRetries !== 0 ||
      !/^conv_[A-Za-z0-9_-]+$/.test(native.id) ||
      !Number.isSafeInteger(native.prefixLength) || native.prefixLength < 0 ||
      native.prefixLength !== request.messages.length - 1 ||
      request.messages.at(-1)?.role !== 'user')) {
    throw new Error('Native conversation requires a bounded root text turn');
  }
  const providerRequest: OpenAIResponseCreateRequest = {
    model: options.model,
    input: request.messages.slice(native?.prefixLength ?? 0).map(mapConversationMessage),
    ...(native ? { conversation: native.id, metadata: { comind_native_turn: String(native.prefixLength) } } : {}),
    store: false,
    reasoning: { effort: options.reasoningEffort },
    max_output_tokens: options.maxOutputTokens,
  };

  return createProviderExecutionEnvelope({
    provider: 'openai',
    requestedModel: options.model,
    canonicalModel: canonicalModelIdentity(options.model, options.processingMode),
    processingMode: options.processingMode,
    executionRole: options.executionRole,
    attemptNumber: options.attemptNumber,
    timeoutMs: options.timeoutMs,
    maxRetries: options.maxRetries,
    request: providerRequest,
  });
}

export function executeOpenAIProviderExecutionEnvelope<TResponse>(
  responses: OpenAIResponseCreateClient<TResponse>,
  envelope: OpenAIProviderExecutionEnvelope
) {
  assertProviderExecutionEnvelopeIntegrity(envelope);
  if (envelope.request.conversation) throw new Error('Native conversation requires governed Test dispatch');
  return responses.create(envelope.request);
}

export function executeOpenAIProviderStreamingEnvelope<TStream>(
  responses: OpenAIResponseStreamingClient<TStream>,
  envelope: OpenAIProviderExecutionEnvelope
) {
  assertProviderExecutionEnvelopeIntegrity(envelope);
  if (envelope.request.conversation) throw new Error('Native conversation streaming is not enabled');
  return responses.create({
    ...envelope.request,
    stream: true,
  });
}

export function quoteOpenAIExecutionEnvelopeExposure(
  envelope: OpenAIProviderExecutionEnvelope,
  preflight: ProviderInputTokenPreflight
): OpenAIProviderExposureQuote {
  assertProviderExecutionEnvelopeIntegrity(envelope);
  const inputTokens = assertProviderInputTokenPreflight(envelope, preflight);
  const quote = quoteOpenAIProviderExposure({
    model: envelope.requested_model,
    processing_mode: envelope.processing_mode,
    max_input_tokens: inputTokens,
    max_output_tokens: envelope.request.max_output_tokens,
  });

  if (quote.model !== envelope.requested_model) {
    throw new Error('OpenAI exposure quote requested-model identity mismatch');
  }
  if (quote.canonical_model !== envelope.canonical_model) {
    throw new Error('OpenAI exposure quote canonical-model identity mismatch');
  }
  if (quote.processing_mode !== envelope.processing_mode) {
    throw new Error('OpenAI exposure quote processing-mode identity mismatch');
  }
  return quote;
}

function openAIRulebookBinding(action: string) {
  return Object.freeze({
    destination_key: 'OPENAI-API',
    region: 'provider-managed',
    action,
  });
}

const unboundOpenAIFundingPreflight: GovernedProviderFundingPreflight = Object.freeze({
  async checkFunding() {
    throw new Error(
      'CREDIT_FUNDING_AUTHORITY_UNBOUND: OpenAI execution requires verified funding scope and paid-fallback protection'
    );
  },
});

export function executeGovernedOpenAIProviderExecutionEnvelope<TResponse>(
  responses: OpenAIResponseCreateClient<TResponse>,
  envelope: OpenAIProviderExecutionEnvelope,
  inputTokenCounter: ProviderInputTokenCounter<OpenAIResponseCreateRequest>,
  budgetAuthority: GovernedProviderBudgetAuthority | undefined,
  paidExecutionLedger: GovernedPaidExecutionLedger | undefined,
  rulebook: OpenAIRulebookExecutionPreflight,
  fundingPreflight?: GovernedProviderFundingPreflight,
  atomicAdmission?: GovernedProviderAtomicAdmission
): Promise<GovernedProviderExecutionResult<TResponse, OpenAIProviderExposureQuote>> {
  if (envelope.request.conversation && (!atomicAdmission || !fundingPreflight)) {
    throw new Error('Native conversation requires exact Test admission and funding');
  }
  return executeGovernedProviderExecution({
    envelope,
    rulebook: {
      evaluator: rulebook.evaluator,
      governance: rulebook.governance,
      binding: openAIRulebookBinding(envelope.request.conversation ? 'responses.create.conversation' : 'responses.create'),
    },
    inputTokenCounter,
    exposureQuoter: {
      quoteExposure: quoteOpenAIExecutionEnvelopeExposure,
    },
    budgetAuthority,
    atomicAdmission,
    fundingPreflight: fundingPreflight ?? unboundOpenAIFundingPreflight,
    paidExecutionLedger,
    requestedToolCalls: 0,
    operationName: envelope.request.conversation ? 'responses.create.conversation' : 'responses.create',
    execute: async (executionEnvelope) => {
      assertProviderExecutionEnvelopeIntegrity(executionEnvelope);
      if (!executionEnvelope.request.conversation) {
        return executeOpenAIProviderExecutionEnvelope(responses, executionEnvelope);
      }
      const result = await responses.create(executionEnvelope.request);
      const response = result as { conversation?: { id?: string }; status?: string; output_text?: string };
      if (response.conversation?.id !== executionEnvelope.request.conversation ||
          response.status !== 'completed' || !response.output_text?.trim()) {
        throw new Error('Native conversation result is uncertain; reconcile before retry');
      }
      return result;
    },
  });
}

async function* retainUncertainStreamExposure<TEvent extends OpenAIStreamEvent>(
  stream: AsyncIterable<TEvent>,
  markUncertain: () => Promise<void>
): AsyncGenerator<TEvent> {
  let completed = false;
  let retentionAttempted = false;
  async function retain() {
    retentionAttempted = true;
    await markUncertain();
  }

  try {
    for await (const event of stream) {
      if (event.type === 'response.completed') {
        if (!event.response?.id?.trim() || event.response.status !== 'completed') {
          throw new Error('OpenAI stream completion could not be verified');
        }
        completed = true;
      }
      if (!completed && ['error', 'response.failed', 'response.incomplete'].includes(event.type)) {
        try {
          await retain();
        } catch (error) {
          throw new Error('OpenAI stream reported an unsuccessful outcome and exposure retention failed', { cause: error });
        }
        yield event;
        return;
      }
      yield event;
    }
    if (!completed) throw new Error('OpenAI stream ended before a verified completion');
  } catch (streamError) {
    if (!completed && !retentionAttempted) {
      try {
        await retain();
      } catch (retentionError) {
        throw new AggregateError([streamError, retentionError], 'OpenAI stream outcome is unknown and exposure retention failed');
      }
    }
    throw streamError;
  } finally {
    if (!completed && !retentionAttempted) await retain();
  }
}

export async function executeGovernedOpenAIProviderStreamingEnvelope<TEvent extends OpenAIStreamEvent>(
  responses: OpenAIResponseStreamingClient<AsyncIterable<TEvent>>,
  envelope: OpenAIProviderExecutionEnvelope,
  inputTokenCounter: ProviderInputTokenCounter<OpenAIResponseCreateRequest>,
  budgetAuthority: GovernedProviderBudgetAuthority | undefined,
  paidExecutionLedger: GovernedPaidExecutionLedger | undefined,
  rulebook: OpenAIRulebookExecutionPreflight,
  fundingPreflight?: GovernedProviderFundingPreflight,
  atomicAdmission?: GovernedProviderAtomicAdmission
): Promise<GovernedProviderExecutionResult<AsyncIterable<TEvent>, OpenAIProviderExposureQuote>> {
  if (envelope.request.conversation) throw new Error('Native conversation streaming is not enabled');
  const result = await executeGovernedProviderExecution({
    envelope,
    rulebook: {
      evaluator: rulebook.evaluator,
      governance: rulebook.governance,
      binding: openAIRulebookBinding('responses.create.stream'),
    },
    inputTokenCounter,
    exposureQuoter: {
      quoteExposure: quoteOpenAIExecutionEnvelopeExposure,
    },
    budgetAuthority,
    atomicAdmission,
    fundingPreflight: fundingPreflight ?? unboundOpenAIFundingPreflight,
    paidExecutionLedger,
    requestedToolCalls: 0,
    operationName: 'responses.create',
    execute: (executionEnvelope) =>
      executeOpenAIProviderStreamingEnvelope(responses, executionEnvelope),
  });
  if (!atomicAdmission) return result;
  const executionId = result.receipt.paid_execution?.execution_id;
  if (!executionId) throw new Error('OpenAI stream is missing its atomic execution receipt');
  return Object.freeze({
    ...result,
    response: retainUncertainStreamExposure(result.response, () => atomicAdmission.markUncertain(executionId)),
  });
}

export function openAIInputTokenCountRequest(
  envelope: OpenAIProviderExecutionEnvelope
): Readonly<OpenAIInputTokenCountRequest> {
  assertProviderExecutionEnvelopeIntegrity(envelope);
  if (envelope.provider !== 'openai') {
    throw new Error('OpenAI input-token counter requires an OpenAI execution envelope');
  }

  return Object.freeze({
    model: envelope.request.model,
    input: envelope.request.input,
    reasoning: envelope.request.reasoning,
    ...(envelope.request.conversation ? { conversation: envelope.request.conversation } : {}),
  });
}

export class OpenAIInputTokenCounter
  implements ProviderInputTokenCounter<OpenAIResponseCreateRequest>
{
  readonly name = 'openai.responses.inputTokens.count';

  constructor(private readonly inputTokens: OpenAIInputTokensClient) {}

  async countInputTokens(envelope: OpenAIProviderExecutionEnvelope) {
    const response = await this.inputTokens.count(openAIInputTokenCountRequest(envelope));
    return response.input_tokens;
  }
}
