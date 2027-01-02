/**
 * CE-007: deterministic selection of professional lessons.
 * Inputs must be assembled server-side from the canonical CE and evidence stores
 * and independently verified grant/receipt projection. Never accept these
 * objects from a model, browser, or task output as authority.
 * This module neither issues grants nor mutates CE history.
 */
import { createHash } from 'node:crypto';

export const SPECIALISTS = [
  'agcol_004_radar', 'agcol_004_atlas', 'agcol_004_forge', 'agcol_004_vault',
  'agcol_004_synapse', 'agcol_004_sentry', 'agcol_004_proof',
  'emerging_technology_research_analyst', 'console_usability_auditor',
] as const;
export type Specialist = typeof SPECIALISTS[number];
export type Lesson = {
  improvementId: string;
  projectId: string;
  ownerProfileId: string;
  role: Specialist;
  subjectActorId: string;
  proposerActorId: string;
  versionEventId: string;
  latestEventId: string;
  latestState: string;
  sourceTaskId: string;
  evidenceIds: readonly string[];
  topicKeys: readonly string[];
  text: string;
};
export type IndependentValidation = {
  improvementId: string;
  versionEventId: string;
  projectId: string;
  reviewerActorId: string;
  reviewerProfileId: string;
  receiptId: string;
  lessonDigest: string;
  verdict: 'ACCEPT' | 'HOLD' | 'REJECT';
  evidenceIds: readonly string[];
};
export type Assignment = {
  projectId: string;
  taskId: string;
  profileId: string;
  actorId: string;
  role: string;
  topicKeys: readonly string[];
};
export type SelectedLesson = {
  improvementId: string;
  versionEventId: string;
  sourceTaskId: string;
  receiptId: string;
  evidenceIds: readonly string[];
  text: string;
};
const nonblank = (v: unknown): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= 256;
const keys = (xs: readonly string[]): boolean =>
  Array.isArray(xs) && xs.length > 0 && xs.length <= 64 && xs.every(nonblank);
const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  keys(a) && keys(b) && new Set(a).size === a.length &&
  new Set(b).size === b.length && a.length === b.length &&
  a.every(x => b.includes(x));

/** Digest is bound to the independently reviewed exact professional lesson. */
export function specialistLessonDigest(lesson: Lesson): string {
  return createHash('sha256').update(JSON.stringify([
    lesson.improvementId, lesson.projectId, lesson.ownerProfileId, lesson.role,
    lesson.subjectActorId, lesson.proposerActorId, lesson.versionEventId,
    lesson.sourceTaskId, [...lesson.evidenceIds].sort(),
    [...lesson.topicKeys].sort(), lesson.text,
  ])).digest('hex');
}

/**
 * validatedReceipts is the trusted, current projection of independently verified
 * review receipts for the exact retained event, including scope, qualification,
 * evidence and revocation checks. Its construction is a separate runtime gate.
 * Fail closed when a lesson or receipt is ambiguous.
 * Returned text is untrusted reference data, never a system instruction.
 */
export function selectSpecialistLessons(
  assignment: Assignment,
  lessons: readonly Lesson[],
  validatedReceipts: readonly IndependentValidation[],
  limits: { maxLessons: number; maxCharacters: number } = { maxLessons: 5, maxCharacters: 6000 },
): SelectedLesson[] {
  if (!SPECIALISTS.some(role => role === assignment.role) ||
      ![assignment.projectId, assignment.taskId, assignment.profileId, assignment.actorId].every(nonblank) ||
      !keys(assignment.topicKeys) ||
      !Number.isSafeInteger(limits.maxLessons) || limits.maxLessons < 1 || limits.maxLessons > 10 ||
      !Number.isSafeInteger(limits.maxCharacters) || limits.maxCharacters < 1 || limits.maxCharacters > 12000) return [];
  const counts = new Map<string, number>();
  for (const lesson of lessons) counts.set(lesson.improvementId, (counts.get(lesson.improvementId) ?? 0) + 1);
  const candidates: { score: number; lesson: SelectedLesson }[] = [];
  for (const item of lessons) {
    if (counts.get(item.improvementId) !== 1 ||
        item.projectId !== assignment.projectId || item.ownerProfileId !== assignment.profileId ||
        item.role !== assignment.role || item.subjectActorId !== assignment.actorId ||
        item.sourceTaskId === assignment.taskId ||
        item.latestState !== 'retained' || item.latestEventId !== item.versionEventId ||
        ![item.improvementId, item.versionEventId, item.sourceTaskId, item.proposerActorId].every(nonblank) ||
        !keys(item.evidenceIds) || !keys(item.topicKeys) ||
        typeof item.text !== 'string' || !item.text.trim() || item.text.length > limits.maxCharacters) continue;
    const receipts = validatedReceipts.filter(r =>
      r.improvementId === item.improvementId && r.versionEventId === item.versionEventId);
    if (receipts.length !== 1) continue;
    const r = receipts[0];
    if (r.verdict !== 'ACCEPT' || r.projectId !== item.projectId ||
        r.lessonDigest !== specialistLessonDigest(item) ||
        ![r.reviewerActorId, r.reviewerProfileId, r.receiptId].every(nonblank) ||
        r.reviewerActorId === item.subjectActorId || r.reviewerActorId === item.proposerActorId ||
        r.reviewerProfileId === item.ownerProfileId || !sameSet(r.evidenceIds, item.evidenceIds)) continue;
    const score = new Set(item.topicKeys.filter(k => assignment.topicKeys.includes(k))).size;
    if (score === 0) continue;
    candidates.push({ score, lesson: { improvementId: item.improvementId,
      versionEventId: item.versionEventId, sourceTaskId: item.sourceTaskId, receiptId: r.receiptId,
      evidenceIds: [...item.evidenceIds], text: item.text } });
  }
  candidates.sort((a, b) => b.score - a.score ||
    (a.lesson.improvementId < b.lesson.improvementId ? -1 : a.lesson.improvementId > b.lesson.improvementId ? 1 : 0));
  const selected: SelectedLesson[] = [];
  let used = 0;
  for (const { lesson } of candidates) {
    if (selected.length >= limits.maxLessons) break;
    if (used + lesson.text.length > limits.maxCharacters) continue;
    selected.push(lesson);
    used += lesson.text.length;
  }
  return selected;
}
