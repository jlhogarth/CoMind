import { registerChatRecovery, turnDigest } from './chat-recovery.js';
import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ConversationLockRunner,
  QueryFunction,
  query,
  withConversationLock,
} from '../db.js';

const CreateConversationSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    project_id: z.string().uuid().optional(),
  })
  .strict();

const AppendMessageSchema = z
  .object({
    role: z.enum(['user', 'assistant', 'system', 'tool']),
    content: z.string().max(100000).refine(value => value.trim().length > 0),
  })
  .strict();

interface AppendMessageResultRow {
  generation_active: boolean;
  msg_id: string | null;
  conv_id: string;
  role: string | null;
  content: string | null;
  created_at: string | null;
  meta: Record<string, unknown> | null;
  capture_event_id: string | null;
}

export function registerConversationRoutes(
  app: FastifyInstance,
  queryFn: QueryFunction = query,
  conversationLock: ConversationLockRunner = withConversationLock
) {
  registerChatRecovery(app, queryFn);
  app.get('/api/conversations', async () => {
    const { rows } = await queryFn<any>(
      'SELECT conv_id, title, source, created_at FROM comind.cm_conversation ORDER BY created_at DESC'
    );
    return rows;
  });

  app.get<{ Params: { id: string } }>('/api/conversations/:id', async (req, reply) => {
    const { id } = req.params;
    const conv = await queryFn<any>('SELECT * FROM comind.cm_conversation WHERE conv_id=$1', [id]);
    if (!conv.rows[0]) return reply.code(404).send({ error: 'Conversation not found' });

    const msgs = await queryFn<any>(
      'SELECT * FROM comind.cm_message WHERE conv_id=$1 ORDER BY created_at ASC, msg_id ASC',
      [id]
    );
    return { conversation: conv.rows[0], messages: msgs.rows };
  });

  app.post('/api/conversations', async (req, reply) => {
    const parsed = CreateConversationSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid body', details: parsed.error.issues });
    }

    const { title, project_id } = parsed.data;
    const { rows } = await queryFn<any>(
      `WITH selected_project AS (
         SELECT project_id, org_id
         FROM comind.cm_project
         WHERE project_id = COALESCE(
           $1::uuid,
           (SELECT (array_agg(project_id))[1] FROM comind.cm_project WHERE slug='comind' HAVING count(*)=1)
         )
           AND org_id IS NOT NULL
       )
       INSERT INTO comind.cm_conversation (org_id, project_id, source, title)
       SELECT org_id, project_id, 'live', $2
       FROM selected_project
       RETURNING conv_id, org_id, project_id, source, title, created_at`,
      [project_id ?? null, title]
    );
    if (!rows[0]) {
      return reply.code(409).send({ error: 'Conversation project scope could not be resolved' });
    }
    return reply.code(201).send(rows[0]);
  });

  app.post<{ Params: { id: string } }>('/api/conversations/:id/messages', async (req, reply) => {
    const { id } = req.params;
    const parsed = AppendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid body', details: parsed.error.issues });
    }

    const { role, content } = parsed.data;
    const token = req.headers['x-cfr-turn'];
    const digest = turnDigest(token);
    if (token !== undefined && (!digest || role !== 'user')) {
      return reply.code(400).send({ error: 'Invalid turn key' });
    }
    const locked = await conversationLock(id.toLowerCase(), async (lockedQuery) => {
      if (digest) {
        const prior = await lockedQuery<AppendMessageResultRow>(
          `SELECT m.*, false AS generation_active, e.capture_event_id
           FROM comind.cm_message m
           JOIN comind.cm_conversation_capture_event e ON e.conv_id=m.conv_id AND e.msg_id=m.msg_id
             AND e.event_type='user_message_observed'
           WHERE m.conv_id=$1 AND m.role='user' AND m.meta->>'cfr_turn_sha256'=$2`,
          [id, digest]);
        if (prior.rows[0]) return prior.rows[0];
      }
      const { rows } = await lockedQuery<AppendMessageResultRow>(
        `WITH conversation_state AS (
           SELECT
             c.conv_id,
             EXISTS (
               SELECT 1
               FROM comind.cm_assistant_generation AS g
               WHERE g.conv_id=c.conv_id AND g.status='active'
             ) AS generation_active
           FROM comind.cm_conversation AS c
           WHERE c.conv_id=$1
         ), inserted AS (
           INSERT INTO comind.cm_message (conv_id, role, content, meta)
           SELECT conv_id, $2, $3, CASE WHEN $4::text IS NOT NULL
             THEN jsonb_build_object('cfr_turn_sha256',$4::text) ELSE NULL END
           FROM conversation_state
           WHERE generation_active=false
           RETURNING msg_id, conv_id, role, content, created_at, meta
         ), captured AS (
           SELECT comind.cm_record_conversation_capture_event(
             p_conv_id => inserted.conv_id,
             p_event_type => CASE inserted.role
               WHEN 'user' THEN 'user_message_observed'
               WHEN 'assistant' THEN 'assistant_message_observed'
               WHEN 'system' THEN 'system_message_observed'
               ELSE 'tool_message_observed'
             END,
             p_role => inserted.role,
             p_content_delta => inserted.content,
             p_msg_id => inserted.msg_id,
             p_source_system => 'comind_server',
             p_source_event_ref => 'message:' || inserted.msg_id::text || ':observed',
             p_raw_payload => jsonb_build_object('capture_path', 'conversation_append_route')
           ) AS capture_event_id
           FROM inserted
         )
         SELECT
           state.generation_active,
           inserted.msg_id,
           state.conv_id,
           inserted.role,
           inserted.content,
           inserted.created_at,
           inserted.meta,
           captured.capture_event_id
         FROM conversation_state AS state
         LEFT JOIN inserted ON TRUE
         LEFT JOIN captured ON TRUE`,
        [id, role, content, digest]
      );
      return rows[0] ?? null;
    });

    if (!locked.acquired) {
      return reply.code(409).send({ error: 'Conversation is generating an assistant response' });
    }
    if (!locked.value) {
      return reply.code(404).send({ error: 'Conversation not found' });
    }
    if (locked.value.generation_active || !locked.value.msg_id || !locked.value.capture_event_id) {
      return reply.code(409).send({ error: 'Conversation is generating an assistant response' });
    }
    if (digest && locked.value.content !== content) {
      return reply.code(409).send({ error: 'Turn key already used for different text' });
    }
    return reply.code(201).send({
      msg_id: locked.value.msg_id,
      conv_id: locked.value.conv_id,
      role: locked.value.role,
      content: locked.value.content,
      created_at: locked.value.created_at,
      meta: locked.value.meta,
    });
  });
}
