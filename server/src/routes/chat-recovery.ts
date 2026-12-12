import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { QueryFunction } from '../db.js';

// The per-turn secret stays in the originating tab. The transcript contains only
// its one-way digest. Do not expose internal draft/repair streams or tool payloads.
export function turnDigest(key: unknown): string | null {
  return typeof key === 'string' && /^[a-f0-9]{64}$/.test(key)
    ? createHash('sha256').update(key).digest('hex') : null;
}

export function registerChatRecovery(app: FastifyInstance, query: QueryFunction) {
  app.get<{ Params: { id: string } }>('/api/conversations/:id/saved-turn', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const digest = turnDigest(req.headers['x-cfr-turn']);
    const { id } = req.params;
    if (!digest || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) {
      return reply.code(404).send({ error: 'Saved turn unavailable' });
    }
    const result = await query<{
      user_id: string; user_content: string; generation_id: string | null; status: string;
      assistant_id: string | null; text: string; last_sequence: string | null;
    }>(`SELECT u.msg_id AS user_id, u.content AS user_content, g.generation_id, coalesce(g.status,'saved') AS status,
       a.msg_id AS assistant_id,
       CASE WHEN g.status='completed' THEN a.content ELSE coalesce(d.partial,'') END AS text,
       d.last_sequence
       FROM comind.cm_message u
       LEFT JOIN LATERAL (
          SELECT generation_id, assistant_msg_id, status FROM comind.cm_assistant_generation
          WHERE conv_id=u.conv_id AND user_msg_id=u.msg_id
          ORDER BY claimed_at DESC, generation_id DESC LIMIT 1
       ) g ON true
       LEFT JOIN comind.cm_message a ON a.conv_id=u.conv_id AND a.msg_id=g.assistant_msg_id AND a.role='assistant'
       LEFT JOIN LATERAL (
          SELECT string_agg(e.content_delta,'' ORDER BY e.sequence_no) AS partial,
                 max(e.sequence_no)::text AS last_sequence
          FROM comind.cm_conversation_capture_event e
          WHERE e.conv_id=u.conv_id AND e.generation_id=g.generation_id
            AND e.event_type='assistant_delta' AND e.raw_payload->>'quality_stage'='direct'
       ) d ON true
       WHERE u.conv_id=$1 AND u.role='user' AND u.meta->>'cfr_turn_sha256'=$2 LIMIT 2`, [id,digest]);
    if (result.rows.length !== 1) return reply.code(404).send({ error: 'Saved turn unavailable' });
    const saved = result.rows[0]!;
    if (saved.status === 'completed' && !saved.assistant_id) {
      return reply.code(409).send({ error: 'Completion evidence missing' });
    }
    return saved;
  });
}
