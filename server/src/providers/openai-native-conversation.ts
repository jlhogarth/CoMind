import { AssistantResponseRequest } from '../assistant.js';

// These bindings are constructed by trusted Test composition, not HTTP input.
// Provider history is a disposable mirror, never the authoritative transcript.
// No runtime resolver or provider lifecycle permissions are installed by this module.
export interface NativeConversationTestBinding {
  readonly environment: 'test';
  readonly conversationId: string;
  readonly tenantKey: string;
  readonly projectScopeKey: string;
  readonly apiProjectId: string;
  readonly providerConversationId: string;
  readonly expiresAt: string;
  readonly providerItems: readonly unknown[];
  readonly approvedInput: string;
}

function textMessage(item: unknown): { role: string; content: string } {
  if (!item || typeof item !== 'object') throw new Error('Unsupported native conversation item');
  const value = item as Record<string, unknown>;
  if (value.type !== 'message' || value.status !== 'completed' ||
      !['user', 'assistant', 'system'].includes(String(value.role)) ||
      !Array.isArray(value.content) || value.content.length !== 1) {
    throw new Error('Unsupported native conversation item');
  }
  const part = value.content[0];
  if (!part || part.type !== (value.role === 'assistant' ? 'output_text' : 'input_text') ||
      typeof part.text !== 'string' ||
      (part.annotations !== undefined && (!Array.isArray(part.annotations) || part.annotations.length !== 0)) ||
      (value.role === 'assistant' && value.phase !== undefined && value.phase !== 'final_answer')) throw new Error('Unsupported native conversation text');
  return { role: String(value.role), content: part.text };
}

export function verifyNativeConversationTestBinding(
  binding: NativeConversationTestBinding,
  request: AssistantResponseRequest,
  scope: { tenant_key: string; project_scope_key: string; human_approved: boolean },
  now = Date.now()
) {
  if (binding.environment !== 'test' || !scope.human_approved ||
      binding.conversationId !== request.conversationId ||
      binding.tenantKey !== scope.tenant_key || binding.projectScopeKey !== scope.project_scope_key ||
      !binding.apiProjectId?.trim() ||
      !/^conv_[A-Za-z0-9_-]+$/.test(binding.providerConversationId) ||
      !(Date.parse(binding.expiresAt) > now) ||
      request.messages.at(-1)?.role !== 'user' ||
      request.messages.at(-1)?.content !== binding.approvedInput) {
    throw new Error('Native conversation Test binding denied');
  }
  const prefix = request.messages.slice(0, -1);
  const remote = binding.providerItems.map(textMessage);
  if (remote.length !== prefix.length || remote.some((item, i) =>
    item.role !== prefix[i].role || item.content !== prefix[i].content)) {
    throw new Error('Native conversation diverges from canonical history; reconciliation required');
  }
  return Object.freeze({ id: binding.providerConversationId, prefixLength: prefix.length });
}
