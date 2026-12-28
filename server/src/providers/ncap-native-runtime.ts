import { createHash } from 'node:crypto';
import type { AssistantResponseRequest } from '../assistant.js';
import type { ConversationLockRunner, QueryFunction } from '../db.js';
import type { GovernedProviderFundingPreflight } from './governed-provider-execution.js';
import { CurrentRuntimeTestAtomicAdmission } from './current-runtime-test-atomic-admission.js';
import type { NativeConversationTestBinding } from './openai-native-conversation.js';

export interface NativeTestScope {
  readonly proposalId: string;
  readonly bindingId: string;
  readonly conversationId: string;
  readonly apiOrganizationId: string;
  readonly apiProjectId: string;
  readonly revision: string;
  readonly credentialDigest: string;
}

interface NativeMirror {
  provider_conversation_id: string;
  tenant_key: string;
  project_scope_key: string;
  expires_at: string;
  history: Array<{ role: string; content: string }>;
  approved_input: string;
}

export interface NativeItemReader {
  listItems(id: string): AsyncIterable<unknown>;
}

export function nativeCredentialDigest(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

function scopeParameters(scope: NativeTestScope): string[] {
  return [scope.proposalId, scope.bindingId, scope.conversationId, scope.apiOrganizationId,
    scope.apiProjectId, scope.revision, scope.credentialDigest];
}

async function readMirror(query: QueryFunction, scope: NativeTestScope): Promise<NativeMirror> {
  const result = await query<NativeMirror>(
    `SELECT * FROM comind.cm_ncap_read_native_test_binding(
      $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text)`,
    scopeParameters(scope)
  );
  if (result.rows.length !== 1) throw new Error('Native Test mirror is unavailable or expired');
  return result.rows[0];
}

export async function withNativeTestBinding<T>(
  lock: ConversationLockRunner,
  reader: NativeItemReader,
  scope: NativeTestScope,
  request: AssistantResponseRequest,
  execute: (
    query: QueryFunction,
    binding: NativeConversationTestBinding,
    funding: GovernedProviderFundingPreflight,
    admission: CurrentRuntimeTestAtomicAdmission
  ) => Promise<T>
): Promise<T> {
  if (request.conversationId !== scope.conversationId) throw new Error('Outside native Test conversation');
  const result = await lock(scope.conversationId, async (query) => {
    let mirror = await readMirror(query, scope);
    if (Date.parse(mirror.expires_at) - Date.now() < 120_000) {
      const renewed = await query<{ renewed: boolean }>(
        `SELECT comind.cm_ncap_renew_native_test_window(
          $1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::text,$7::text) AS renewed`,
        scopeParameters(scope)
      );
      if (renewed.rows.length !== 1 || renewed.rows[0].renewed !== true) {
        throw new Error('Native Test execution authority could not be renewed');
      }
      mirror = await readMirror(query, scope);
    }
    if (request.messages.length !== mirror.history.length ||
        request.messages.some((message, i) =>
          message.role !== mirror.history[i].role || message.content !== mirror.history[i].content) ||
        request.messages.at(-1)?.role !== 'user' ||
        request.messages.at(-1)?.content !== mirror.approved_input) {
      throw new Error('Native Test requires the exact complete approved canonical history');
    }
    const providerItems: unknown[] = [];
    for await (const item of reader.listItems(mirror.provider_conversation_id)) {
      if (providerItems.length >= mirror.history.length - 1) {
        throw new Error('Native conversation diverges from canonical history; reconciliation required');
      }
      providerItems.push(item);
    }
    const binding: NativeConversationTestBinding = Object.freeze({
      environment: 'test', conversationId: scope.conversationId,
      tenantKey: mirror.tenant_key, projectScopeKey: mirror.project_scope_key,
      apiProjectId: scope.apiProjectId, providerConversationId: mirror.provider_conversation_id,
      expiresAt: mirror.expires_at, providerItems, approvedInput: mirror.approved_input,
    });
    const funding: GovernedProviderFundingPreflight = {
      async checkFunding(envelope) {
        const body = envelope.request as { conversation?: string };
        const current = await readMirror(query, scope);
        if (envelope.provider !== 'openai' || envelope.requested_model !== 'gpt-6-luna' ||
            envelope.execution_role !== 'root' || envelope.processing_mode !== 'standard' ||
            envelope.attempt_number !== 1 || envelope.max_retries !== 0 ||
            body.conversation !== binding.providerConversationId ||
            current.provider_conversation_id !== body.conversation ||
            current.approved_input !== mirror.approved_input ||
            JSON.stringify(current.history) !== JSON.stringify(mirror.history)) {
          throw new Error('Native Test authority changed before dispatch');
        }
      },
    };
    return execute(query, binding, funding, new CurrentRuntimeTestAtomicAdmission(query, scope));
  });
  if (!result.acquired) throw new Error('Native Test conversation lease is busy');
  return result.value;
}
