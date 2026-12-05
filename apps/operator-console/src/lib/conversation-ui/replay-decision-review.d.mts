export function projectReplayDecisionReview(
  generationId: string,
  receipts: readonly { localSequence: number; delta: string | null }[],
): unknown;
