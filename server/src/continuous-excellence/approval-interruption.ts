/** A planning gate for interrupted external actions. It performs no external mutation. */
export type ApprovalInterruptionDecision =
  | 'completed'
  | 'reconcile'
  | 'retry'
  | 'continue_independent'
  | 'escalate';

export interface ApprovalInterruptionInput {
  operationId: string;
  authority: 'authorized' | 'requires_approval' | 'unknown';
  platformConfirmation: 'not_required' | 'required' | 'unknown';
  providerReadback: 'completed' | 'not_applied' | 'uncertain' | 'unavailable';
  retryIsIdempotent: boolean;
  retryBudgetRemaining: boolean;
  independentWorkAvailable: boolean;
}

export interface ApprovalInterruptionPlan {
  operationId: string;
  decision: ApprovalInterruptionDecision;
  reason: string;
  affectedActionAllowed: boolean;
  independentWorkAllowed: boolean;
}

export function planApprovalInterruption(input: ApprovalInterruptionInput): ApprovalInterruptionPlan {
  if (!input.operationId.trim()) throw new Error('Durable operation ID required');
  const plan = (decision: ApprovalInterruptionDecision, reason: string, affectedActionAllowed = false): ApprovalInterruptionPlan => ({
    operationId: input.operationId,
    decision,
    reason,
    affectedActionAllowed,
    independentWorkAllowed: input.independentWorkAvailable && input.authority === 'authorized',
  });

  // A successful provider readback wins over an expired UI prompt.
  if (input.providerReadback === 'completed') return plan('completed', 'provider_readback_completed');
  if (input.authority !== 'authorized') return plan('escalate', 'authority_not_verified');
  if (input.platformConfirmation === 'required') return plan('escalate', 'platform_confirmation_required');
  if (input.platformConfirmation === 'unknown') return plan('reconcile', 'platform_confirmation_unknown');
  if (input.providerReadback === 'uncertain' || input.providerReadback === 'unavailable') {
    return plan('reconcile', 'provider_effect_unknown');
  }
  if (input.retryIsIdempotent && input.retryBudgetRemaining) return plan('retry', 'not_applied_idempotent_bounded_retry', true);
  if (input.independentWorkAvailable) return plan('continue_independent', 'retry_not_proven_safe');
  return plan('escalate', 'retry_not_proven_safe');
}
