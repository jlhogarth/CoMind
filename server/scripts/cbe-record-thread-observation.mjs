import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import { normalizeChatgptConversationUrl } from '../lib/chatgpt-conversation-identity.js';

// An operator supplies browser evidence. This module does not authenticate a
// browser, establish a human origin, or create dispatch authority.
export const captureSchema = z.strictObject({
  captureId: z.uuid(), workKey: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  observedAt: z.iso.datetime({ offset: true }),
  bindingEventId: z.uuid(), conversationId: z.uuid(),
  observedConversationUrl: z.string().max(512),
  userMessageId: z.uuid().nullable(), assistantMessageId: z.uuid().nullable(),
  state: z.enum(['interrupted', 'idle', 'generating', 'completed', 'unavailable']),
  unavailableReason: z.enum(['message_identity_unavailable', 'thread_not_readable']).optional(),
  readerEvidenceRef: z.string().regex(/^cua:thread-observation:[0-9a-f-]{36}$/),
}).superRefine((value, ctx) => {
  let url;
  try { url = new URL(value.observedConversationUrl); } catch { /* Invalid URL is rejected below. */ }
  if (!url || url.search || url.hash || url.href !== value.observedConversationUrl)
    ctx.addIssue({ code: 'custom', message: 'exact_url_without_query_required' });
  if (normalizeChatgptConversationUrl(value.observedConversationUrl)
      !== `https://chatgpt.com/c/${value.conversationId}`) ctx.addIssue({ code: 'custom', message: 'foreign_thread' });
  if (value.state === 'unavailable') {
    if (!value.unavailableReason || value.userMessageId !== null || value.assistantMessageId !== null)
      ctx.addIssue({ code: 'custom', message: 'unavailable_identity_required' });
  } else if (!value.userMessageId || value.unavailableReason || (value.state === 'completed' && !value.assistantMessageId)) {
    ctx.addIssue({ code: 'custom', message: 'current_message_identity_required' });
  }
});

const literal = value => `'${value.replaceAll("'", "''")}'`;
export const sourceRef = capture => `cbe-obs-001:${capture.captureId}`;

function detailsFor(capture) {
  const { captureId, workKey, readerEvidenceRef, observedAt, ...data } = capture;
  return { aedStallEvidence: { kind: 'visible_thread_readback', data: {
    source: 'chatgpt_visible_readback', ...data,
  } }, operatorCapture: { version: 1, captureId, workKey, observedAt, readerEvidenceRef,
    provenance: 'operator_assisted_browser_observation', unattendedCollector: false } };
}
export function compileObservationSql(input) {
  const capture = captureSchema.parse(input);
  const { workKey, observedAt } = capture;
  const details = detailsFor(capture);
  const ref = literal(sourceRef(capture));
  return `BEGIN ISOLATION LEVEL READ COMMITTED;
SET LOCAL statement_timeout = '10s';
SET LOCAL lock_timeout = '5s';
DO $cbe_observation$
DECLARE
  payload jsonb := convert_from(decode('${Buffer.from(JSON.stringify(details)).toString('base64')}', 'base64'), 'UTF8')::jsonb;
  v_work_key text := ${literal(workKey)};
  observed_at timestamptz := ${literal(observedAt)}::timestamptz;
  binding jsonb;
  existing comind_pm.pm_events%ROWTYPE;
  n integer;
BEGIN
  -- Same lock as MP-007 bind/unbind/title history writers, then receipt lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('lane-conversation:' || v_work_key, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('COMIND:chatgpt:' || ${ref}, 0));
  binding := comind_pm.resolve_lane_conversation_binding(v_work_key);
  IF binding->>'status' IS DISTINCT FROM 'active'
     OR binding->>'executionSurface' IS DISTINCT FROM 'chatgpt'
     OR binding->>'bindingEventId' IS DISTINCT FROM payload #>> '{aedStallEvidence,data,bindingEventId}'
     OR binding->>'externalConversationId' IS DISTINCT FROM payload #>> '{aedStallEvidence,data,conversationId}'
     OR binding->>'registeredConversationUrl' IS DISTINCT FROM
       'https://chatgpt.com/c/' || (payload #>> '{aedStallEvidence,data,conversationId}') THEN
    RAISE EXCEPTION 'observation_binding_changed';
  END IF;
  SELECT count(*) INTO n FROM comind_pm.pm_events e
    JOIN comind_pm.pm_projects p ON p.id=e.project_id
    WHERE p.project_key='COMIND' AND e.source_system='chatgpt' AND e.source_ref=${ref};
  IF n > 1 THEN RAISE EXCEPTION 'duplicate_observation_receipts'; END IF;
  IF n = 1 THEN
    SELECT e.* INTO existing FROM comind_pm.pm_events e JOIN comind_pm.pm_projects p ON p.id=e.project_id
      WHERE p.project_key='COMIND' AND e.source_system='chatgpt' AND e.source_ref=${ref};
    IF existing.details IS DISTINCT FROM payload OR existing.occurred_at IS DISTINCT FROM observed_at
       OR existing.actor IS DISTINCT FROM 'CBE-OBS-001' OR existing.actor_type IS DISTINCT FROM 'agent'
       OR existing.event_type IS DISTINCT FROM 'verification'
       OR existing.work_item_id IS DISTINCT FROM (SELECT w.id FROM comind_pm.pm_work_items w
         JOIN comind_pm.pm_projects p ON p.id=w.project_id WHERE p.project_key='COMIND' AND w.work_key=v_work_key) THEN
      RAISE EXCEPTION 'observation_replay_conflict';
    END IF;
  ELSE
    IF observed_at > clock_timestamp() OR observed_at < clock_timestamp() - interval '15 minutes' THEN
      RAISE EXCEPTION 'observation_not_fresh';
    END IF;
    PERFORM comind_pm.record_runbook_event(
      'COMIND','verification','CBE-OBS-001','Operator-assisted exact-thread observation',
      v_work_key,'agent','Observation metadata only; no wake authority','informational',
      NULL,NULL,NULL,'chatgpt',${ref},payload,'[]'::jsonb,observed_at,false);
  END IF;
END
$cbe_observation$;
SELECT e.id AS "eventId",e.details,e.occurred_at AS "observedAt",e.actor_type AS "actorType",
  e.source_ref AS "sourceRef",e.event_type AS "eventType"
FROM comind_pm.pm_events e JOIN comind_pm.pm_projects p ON p.id=e.project_id
WHERE p.project_key='COMIND' AND e.source_system='chatgpt' AND e.source_ref=${ref};
COMMIT;`;
}

export function observationReadbackSql(input) {
  const capture = captureSchema.parse(input);
  return `SELECT e.id AS "eventId",e.details,e.occurred_at AS "observedAt",e.actor_type AS "actorType",
    e.source_ref AS "sourceRef",e.event_type AS "eventType"
    FROM comind_pm.pm_events e JOIN comind_pm.pm_projects p ON p.id=e.project_id
    WHERE p.project_key='COMIND' AND e.source_system='chatgpt' AND e.source_ref=${literal(sourceRef(capture))};`;
}

export function verifyObservationReceipt(input, rows) {
  const capture = captureSchema.parse(input);
  const row = rows.length === 1 ? rows[0] : null;
  if (!row || !z.uuid().safeParse(row.eventId).success || row.actorType !== 'agent'
      || row.eventType !== 'verification' || row.sourceRef !== sourceRef(capture)
      || +new Date(row.observedAt) !== +new Date(capture.observedAt)
      || !isDeepStrictEqual(row.details, detailsFor(capture))) throw new Error('receipt_readback_mismatch');
  return row.eventId;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [mode, path] = process.argv.slice(2);
    if (!path || !['--sql', '--readback-sql', '--record'].includes(mode)) throw new Error('arguments');
    const input = JSON.parse(await readFile(path, 'utf8'));
    const sql = mode === '--readback-sql' ? observationReadbackSql(input) : compileObservationSql(input);
    if (mode !== '--record') process.stdout.write(sql + '\n');
    else {
      const connectionString = process.env.CBE_OBSERVATION_DATABASE_URL;
      if (!connectionString) throw new Error('operator_connection_required');
      const { default: pg } = await import('pg');
      const client = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
      await client.connect();
      try { await client.query(sql); } finally { await client.end(); }
      const independent = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
      await independent.connect();
      try {
        const result = await independent.query(observationReadbackSql(input));
        verifyObservationReceipt(input, result.rows);
        console.log(JSON.stringify({ eventId: result.rows[0].eventId, readback: 'verified', wakeAuthorized: false }));
      } finally { await independent.end(); }
    }
  } catch {
    console.error('Observation not accepted or delivery uncertain. Read back the same captureId before retrying.');
    process.exitCode = 1;
  }
}
