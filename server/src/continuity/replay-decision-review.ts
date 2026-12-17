import { z } from 'zod';
import {
  createDecisionReconsiderationReviewRequest,
  evaluateDecisionReconsiderationTrigger,
  verifyDecisionReconsiderationRecord,
  type DecisionReconsiderationRecord,
} from './reconsideration.js';

const reference = z.string().trim().min(1).max(1024);
const recordEnvelope = z.looseObject({
  scopeSemanticKey: z.literal('scope:cfr-decision-recovery-scheduler'),
  checkpointId: reference,
});
const observationSchema = z.strictObject({
  observationId: reference,
  triggerId: reference,
  conditionId: reference,
  assertionMode: z.literal('explicit_evidence'),
  disposition: z.literal('observed'),
  value: z.strictObject({
    kind: z.literal('threshold'),
    metricRef: reference,
    value: z.number().nonnegative(),
    unitRef: reference,
  }),
  observedAt: z.iso.datetime(),
  evidenceRefs: z.array(reference).min(1).max(256),
  sourceRef: reference,
});
const contextSchema = z.strictObject({ uncertainty: z.string().trim().min(1).max(4096) });

interface ReviewReceipt {
  localSequence: number;
  delta: string | null;
}

function decode(receipt: ReviewReceipt, sequence: number): unknown {
  if (receipt.localSequence !== sequence || receipt.delta === null) throw new Error('Incomplete review receipt');
  return JSON.parse(receipt.delta) as unknown;
}

/** Reconstructs the isolated scheduler case from the already owner-scoped replay. */
export function projectReplayDecisionReview(generationId: string, receipts: readonly ReviewReceipt[]) {
  if (receipts.length === 0 || receipts.length > 3) return null;

  try {
    const raw = decode(receipts[0], 1);
    const envelope = recordEnvelope.parse(raw);
    if (envelope.checkpointId !== `checkpoint:${generationId}`) return null;
    const record = raw as DecisionReconsiderationRecord;
    if (!verifyDecisionReconsiderationRecord(record) || record.triggers.length !== 1) return null;

    const [trigger] = record.triggers;
    const identity = {
      decisionRef: record.decisionRef,
      checkpointId: record.checkpointId,
      selectedOptionRef: record.selectedOptionRef,
      recordDigest: record.recordDigest,
    };
    if (receipts.length === 1) return { ...identity, state: 'awaiting_evidence' as const };

    const observation = observationSchema.parse(decode(receipts[1], 2));
    if (observation.triggerId !== trigger.triggerId || !observation.evidenceRefs.includes(observation.sourceRef)) return null;
    if (receipts.length === 2) return { ...identity, state: 'awaiting_evidence' as const };
    const context = contextSchema.parse(decode(receipts[2], 3));

    const evaluation = evaluateDecisionReconsiderationTrigger(record, trigger.triggerId, [observation], observation.observedAt);
    const review = evaluation.status === 'SATISFIED'
      ? createDecisionReconsiderationReviewRequest(record, evaluation)
      : null;
    return {
      ...identity,
      state: review ? 'independent_review_required' as const : 'trigger_unresolved' as const,
      observedAt: observation.observedAt,
      evidenceRefs: evaluation.evidenceRefs,
      uncertainty: context.uncertainty,
      evaluationDigest: evaluation.evaluationDigest,
      review,
    };
  } catch {
    return null;
  }
}
