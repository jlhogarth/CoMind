import {
  SPECIALISTS, selectSpecialistLessons,
  type Assignment, type IndependentValidation, type Lesson, type SelectedLesson,
} from './specialist-learning.js';

/**
 * Private server-side candidate projection from existing CE tables.
 * Use the actual retained event and canonical linked evidence IDs; no new
 * lesson table or direct writes. The retained event details must use the
 * ce007_lesson object with text and topic_keys. Only a trusted verified receipt
 * projection may authorize selection; a CE event by itself is insufficient.
 */
export const SPECIALIST_LESSON_SQL = `
SELECT i.improvement_id::text AS "improvementId", i.project_id::text AS "projectId",
       p.profile_id::text AS "ownerProfileId", p.role_code AS role,
       i.owner_actor_id::text AS "subjectActorId", origin.actor_id::text AS "proposerActorId",
       latest.event_id::text AS "versionEventId", latest.event_id::text AS "latestEventId",
       latest.event_type AS "latestState", i.task_id::text AS "sourceTaskId",
       jsonb_agg(DISTINCT link.evidence_id::text) AS "evidenceIds",
       latest.details->'ce007_lesson'->'topic_keys' AS "topicKeys",
       latest.details->'ce007_lesson'->>'text' AS text
FROM comind.cm_ce_improvement i
JOIN comind.cm_foundry_agent_profile p ON p.actor_id = i.owner_actor_id
JOIN LATERAL (
  SELECT e.event_id, e.event_type, e.details
  FROM comind.cm_ce_improvement_event e
  WHERE e.improvement_id=i.improvement_id
  ORDER BY e.event_ordinal DESC NULLS LAST, e.event_id DESC LIMIT 1
) latest ON latest.event_type='retained'
JOIN LATERAL (
  SELECT e.actor_id FROM comind.cm_ce_improvement_event e
  WHERE e.improvement_id=i.improvement_id AND e.event_type='proposed'
  ORDER BY e.event_ordinal ASC NULLS LAST, e.event_id ASC LIMIT 1
) origin ON origin.actor_id IS NOT NULL
JOIN comind.cm_ce_improvement_evidence link ON link.improvement_id=i.improvement_id
JOIN comind.cm_evidence evidence ON evidence.evidence_id=link.evidence_id
WHERE i.project_id=$1::uuid AND p.profile_id=$2::uuid AND p.actor_id=$3::uuid
  AND p.role_code=$4 AND p.status='active'
  AND i.task_id IS NOT NULL AND i.task_id<>$5::uuid
  AND jsonb_typeof(latest.details->'ce007_lesson')='object'
  AND jsonb_typeof(latest.details->'ce007_lesson'->'text')='string'
  AND jsonb_typeof(latest.details->'ce007_lesson'->'topic_keys')='array'
  AND (latest.details->'ce007_lesson'->'topic_keys') ?| $6::text[]
GROUP BY i.improvement_id,p.profile_id,p.role_code,origin.actor_id,latest.event_id,
         latest.event_type,latest.details
ORDER BY i.improvement_id LIMIT 200`;

type ReadQuery = (sql: string, params: (string | readonly string[])[]) => Promise<{ rows: Lesson[] }>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Caller supplies a current independently verified receipt projection.
 * This function is a read-only consumer, never an agent dispatch or authority gate.
 * Missing receipts skip the query and return no intelligence.
 */
export async function retrieveSpecialistLessons(
  query: ReadQuery,
  assignment: Assignment,
  validatedReceipts: readonly IndependentValidation[],
): Promise<SelectedLesson[]> {
  if (!SPECIALISTS.some(role => role === assignment.role) ||
      ![assignment.projectId,assignment.profileId,assignment.actorId,assignment.taskId].every(id => uuid.test(id)) ||
      !Array.isArray(assignment.topicKeys) || assignment.topicKeys.length < 1 || assignment.topicKeys.length > 64 ||
      !assignment.topicKeys.every(key => typeof key === 'string' && key.trim() && key.length <= 256) ||
      !validatedReceipts.some(receipt => receipt.projectId === assignment.projectId && receipt.verdict === 'ACCEPT')) return [];
  const result = await query(SPECIALIST_LESSON_SQL,
    [assignment.projectId,assignment.profileId,assignment.actorId,assignment.role,assignment.taskId,assignment.topicKeys]);
  // At cap, completeness of the set is unknown. Do not silently truncate the
  // professional record and claim comprehensive selection.
  if (result.rows.length >= 200) return [];
  return selectSpecialistLessons(assignment,result.rows,validatedReceipts);
}
