import { createHash } from 'node:crypto';
import { normalizeChatgptConversationUrl } from '../browser-executor/chatgpt-handoff.js';

export type ApprovalRequestKey = {
  source: 'foundry' | 'codex' | 'responses_api';
  requestId: string;
};

export interface ApprovalRequestSnapshot extends ApprovalRequestKey {
  revision: string;
  state: 'awaiting_operator' | 'closed' | 'unknown';
  decision: 'verified_unanswered' | 'answered' | 'unreconciled';
  expiresAt: number | null;
  provider: 'CoMind' | 'Supabase' | 'Vercel' | 'GitHub' | 'OpenAI';
  action: 'Approve request' | 'Allow' | 'Sign in' | 'Respond';
  origin: {
    observedUrl: string;
    registeredUrl: string;
  } | null;
}

export interface ApprovalAlert {
  id: string;
  title: '🔔 Approval needed';
  provider: ApprovalRequestSnapshot['provider'];
  action: ApprovalRequestSnapshot['action'];
  conversationUrl: string;
  expiresAt: number | null;
}

export interface ApprovalAlertBindings {
  // Reconcile the source state and any newer operator decision before returning.
  readRequest: (key: ApprovalRequestKey) => Promise<ApprovalRequestSnapshot | null>;
  // In one transaction, confirm the same pending revision and persist at most one outbox item per alert ID.
  enqueueIfCurrent: (request: ApprovalRequestKey, revision: string, alert: ApprovalAlert) => Promise<boolean>;
  now: () => number;
}

export async function captureApprovalAlert(
  request: ApprovalRequestKey,
  bindings: ApprovalAlertBindings,
): Promise<'queued' | 'suppressed' | 'not_queued'> {
  if (!request.requestId.trim()) throw new Error('Approval request ID required');
  const current = await bindings.readRequest(request);
  if (!current || current.source !== request.source || current.requestId !== request.requestId || !current.revision.trim()) {
    return 'suppressed';
  }
  if (current.state !== 'awaiting_operator' || current.decision !== 'verified_unanswered') return 'suppressed';
  const now = bindings.now();
  if (!Number.isFinite(now) || (current.expiresAt !== null && (!Number.isFinite(current.expiresAt) || current.expiresAt <= now))) {
    return 'suppressed';
  }
  if (!current.origin) return 'suppressed';
  const observed = normalizeChatgptConversationUrl(current.origin.observedUrl);
  const registered = normalizeChatgptConversationUrl(current.origin.registeredUrl);
  if (!observed || observed !== registered || registered !== current.origin.registeredUrl) return 'suppressed';

  const id = createHash('sha256').update(JSON.stringify([request.source, request.requestId])).digest('hex');
  const queued = await bindings.enqueueIfCurrent(request, current.revision, {
    id,
    title: '🔔 Approval needed',
    provider: current.provider,
    action: current.action,
    conversationUrl: observed,
    expiresAt: current.expiresAt,
  });
  return queued ? 'queued' : 'not_queued';
}
