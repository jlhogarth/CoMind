import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DurableConversationRecovery } from '../conversation-stream-recovery.js';
import type { QueryFunction } from '../db.js';
import { projectReplayDecisionReview } from '../continuity/replay-decision-review.js';

const conversationSource = 'cfr_002d_local';
const provider = 'cfr_002d_synthetic_provider';
const identitySchema = z.object({ actorId: z.uuid(), projectId: z.uuid() });
const id = z.uuid().transform(value => value.toLowerCase());
const paramsSchema = z.object({ conversationId: id, generationId: id });
const querySchema = z.strictObject({
  after: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative()).optional(),
  view: z.literal('decision-review').optional(),
}).refine(query => query.view === undefined || query.after === undefined);
const receiptSchema = z.object({
  generationId: z.uuid(),
  localSequence: z.number().int().positive(),
  providerEventType: z.enum(['response.output_text.delta', 'response.completed']),
  providerSequenceNumber: z.number().int().nonnegative().nullable(),
  providerResponseId: z.string().nullable(),
  delta: z.string().nullable(),
});

type ReplayIdentity = z.infer<typeof identitySchema>;
type ReplayRow = z.infer<typeof receiptSchema> & {
  status: 'active' | 'interrupted' | 'completed' | 'failed';
  captureEventId: string | null;
};

interface TestReplayDependencies {
  // The caller resolves the actor and project through the trusted Test session issuer.
  authenticate: (bearer: string) => Promise<ReplayIdentity | null>;
  query: QueryFunction;
}

// The scope check and receipt read share one database snapshot. A mismatched
// conversation, generation, project, or owner looks like an absent resource.
const replaySql = `
  SELECT g.status,
         g.generation_id AS "generationId",
         e.capture_event_id AS "captureEventId",
         e.raw_payload->'local_sequence' AS "localSequence",
         e.raw_payload->>'event_type' AS "providerEventType",
         e.raw_payload->'provider_sequence' AS "providerSequenceNumber",
         e.raw_payload->>'response_id' AS "providerResponseId",
         CASE WHEN e.event_type = 'assistant_delta' THEN e.content_delta END AS delta
  FROM comind.cm_conversation AS c
  JOIN comind.cm_assistant_generation AS g ON g.conv_id = c.conv_id
  LEFT JOIN comind.cm_conversation_capture_event AS e
    ON e.conv_id = c.conv_id AND e.generation_id = g.generation_id
   AND e.source_system = g.provider
  WHERE c.conv_id = $1 AND g.generation_id = $2 AND c.owner_actor_id = $3
    AND c.project_id = $4 AND c.source = $5 AND g.provider = $6
  ORDER BY e.sequence_no`;

/** The isolated proof server mounts this route with its own Test identity and reader. */
export function registerTestConversationReplayRoute(app: FastifyInstance, dependencies: TestReplayDependencies) {
  app.get('/api/cfr-002d/conversations/:conversationId/turns/:generationId/events', {
    errorHandler(_error, _request, reply) {
      return reply.code(503).send({ error: 'Durable replay is unavailable' });
    },
  }, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');

    const bearer = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    const identity = identitySchema.safeParse(bearer ? await dependencies.authenticate(bearer) : null);
    if (!identity.success) return reply.code(401).send({ error: 'Authentication required' });

    const params = paramsSchema.safeParse(request.params);
    const query = querySchema.safeParse(request.query);
    if (!params.success || !query.success) {
      return reply.code(400).send({ error: 'Invalid replay request' });
    }

    const { conversationId, generationId } = params.data;
    const { actorId, projectId } = identity.data;
    const after = query.data.after ?? 0;
    const { rows } = await dependencies.query<ReplayRow>(replaySql, [
      conversationId, generationId, actorId, projectId, conversationSource, provider,
    ]);
    if (!rows.length) return reply.code(404).send({ error: 'Replay not found' });

    const captured = receiptSchema.array().safeParse(rows.filter(row => row.captureEventId !== null));
    if (!captured.success) return reply.code(409).send({ error: 'Durable replay is incomplete' });

    const recovery = new DurableConversationRecovery(async () => captured.data);
    const result = await recovery.resume(generationId, 0);
    const lastLocalSequence = result.nextLocalSequence - 1;
    if (result.interruption === 'unrecoverable_gap') {
      return reply.code(409).send({ error: 'Durable replay is incomplete' });
    }
    if (query.data.view === 'decision-review') {
      if (result.interruption) return reply.code(409).send({ error: 'Decision review replay is ambiguous' });
      const decision = projectReplayDecisionReview(generationId, captured.data);
      return decision ?? reply.code(409).send({ error: 'Decision review is unavailable' });
    }
    if (after > lastLocalSequence) {
      return reply.code(409).send({ error: 'Acknowledgement exceeds the durable replay' });
    }

    return {
      generationId,
      status: rows[0].status,
      lastLocalSequence,
      receipts: result.receipts.filter(receipt => receipt.localSequence > after),
    };
  });
}
