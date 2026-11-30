import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { isProgressEvent } from '../lib/aed-liveness.js';
import { eligibleForDispatch } from '../lib/l4a-semantic-progress.js';

const timestamp = z.iso.datetime({ offset: true });
const ref = z.string().trim().min(1).max(512);
const uuid = z.uuid();
const progressEvent = z.strictObject({ id: uuid, type: ref, at: timestamp, verified: z.boolean(), sourceRef: ref });
const observation = z.strictObject({
  observationId: uuid, observedAt: timestamp, source: z.literal('chatgpt_visible_readback'), sourceRef: ref,
  conversationId: uuid, bindingEventId: uuid, userMessageId: ref, assistantMessageId: ref.nullable(),
  state: z.enum(['interrupted', 'idle', 'generating', 'completed', 'unavailable']),
});
const snapshotSchema = z.strictObject({
  lane: z.strictObject({
    workKey: ref, status: z.enum(['open', 'ready', 'in_progress', 'stalled', 'waiting', 'blocked', 'done', 'closed', 'completed', 'cancelled']),
    observedAt: timestamp, sourceRef: ref, actionable: z.boolean(), dependenciesValid: z.boolean(),
    waiting: z.boolean(), blocked: z.boolean(), mandatoryStop: z.boolean(), activeLease: z.boolean(),
    wakeCondition: ref.nullable(), blocker: ref.nullable(), events: z.array(progressEvent).max(200),
  }),
  binding: z.strictObject({ workKey: ref, bindingEventId: uuid, externalConversationId: uuid,
    executionSurface: z.literal('chatgpt'), status: z.enum(['active', 'inactive']), registeredConversationUrl: ref }).nullable(),
  checkpoint: z.strictObject({
    eventId: uuid, sourceRef: ref, workKey: ref, bindingEventId: uuid, conversationId: uuid,
    recordedAt: timestamp, expectedProgressBy: timestamp, userMessageId: ref, baselineAssistantMessageId: ref.nullable(),
  }).nullable(),
  observations: z.array(observation).max(20),
});

const MAX_AGE_MS = 15 * 60_000;
const MIN_IDLE_SEPARATION_MS = 60_000;
const at = Date.parse;

export function correlateChatgptStall(input, now = new Date()) {
  if (input?.lane === null) return { state: 'unverified', reason: 'canonical_lane_readback_missing', wakeAuthorized: false };
  const parsed = snapshotSchema.safeParse(input);
  if (!parsed.success) return { state: 'unverified', reason: 'invalid_or_incomplete_snapshot', wakeAuthorized: false };
  const { lane, binding, checkpoint, observations } = parsed.data;
  const base = { workKey: lane.workKey, observedAt: now.toISOString(), wakeAuthorized: false };
  const hold = (state, reason) => ({ ...base, state, reason });
  const current = (time) => at(time) <= +now && +now - at(time) <= MAX_AGE_MS;
  if (!current(lane.observedAt)) return hold('unverified', 'lane_readback_stale');
  if (['done', 'closed', 'completed', 'cancelled'].includes(lane.status)) return hold('excluded', 'terminal_lane');
  if (lane.waiting || lane.wakeCondition || lane.status === 'waiting') return hold('excluded', 'waiting_for_wake_condition');
  if (lane.blocked || lane.blocker || lane.status === 'blocked' || !lane.dependenciesValid || lane.mandatoryStop) {
    return hold('excluded', 'blocked_or_dependency_not_clear');
  }
  if (lane.activeLease) return hold('excluded', 'active_owner_lease');
  if (!lane.actionable) return hold('excluded', 'no_pending_action');
  if (!binding || binding.status !== 'active' || binding.workKey !== lane.workKey
      || binding.registeredConversationUrl !== `https://chatgpt.com/c/${binding.externalConversationId}`) {
    return hold('unverified', 'exact_active_binding_missing');
  }
  if (!checkpoint || checkpoint.workKey !== lane.workKey || checkpoint.bindingEventId !== binding.bindingEventId
      || checkpoint.conversationId !== binding.externalConversationId
      || at(checkpoint.expectedProgressBy) <= at(checkpoint.recordedAt)) {
    return hold('unverified', 'expected_progress_checkpoint_missing_or_unbound');
  }
  if (+now <= at(checkpoint.expectedProgressBy)) return hold('excluded', 'progress_deadline_not_overdue');

  const progress = lane.events.filter(event => isProgressEvent(event) && at(event.at) <= +now)
    .sort((a, b) => at(b.at) - at(a.at));
  const lastProgress = progress[0];
  if (lastProgress && at(lastProgress.at) > at(checkpoint.recordedAt)) return hold('excluded', 'verified_work_progress_since_checkpoint');
  if (!lastProgress) return hold('unverified', 'no_verified_work_progress_baseline');

  const reads = observations.filter(read => read.conversationId === binding.externalConversationId
    && read.bindingEventId === binding.bindingEventId && current(read.observedAt)
    && at(read.observedAt) >= at(checkpoint.expectedProgressBy))
    .sort((a, b) => at(b.observedAt) - at(a.observedAt));
  const latest = reads[0];
  if (!latest || latest.state === 'unavailable') return hold('unverified', 'fresh_exact_thread_readback_missing');
  if (at(lane.observedAt) < at(latest.observedAt)) return hold('unverified', 'lane_readback_predates_thread_observation');
  if (latest.userMessageId !== checkpoint.userMessageId || ['generating', 'completed'].includes(latest.state)) {
    return hold('excluded', 'thread_has_new_or_active_work');
  }

  let observedFailure = [latest];
  let detection = 'visible_interruption';
  if (latest.state === 'idle') {
    // Require the matched user message to remain unanswered across two independent reads.
    if (latest.assistantMessageId !== checkpoint.baselineAssistantMessageId) return hold('unverified', 'assistant_tail_changed');
    const prior = reads[1];
    if (!prior || prior.state !== 'idle' || prior.userMessageId !== checkpoint.userMessageId
        || prior.assistantMessageId !== checkpoint.baselineAssistantMessageId
        || prior.observationId === latest.observationId || prior.sourceRef === latest.sourceRef
        || at(latest.observedAt) - at(prior.observedAt) < MIN_IDLE_SEPARATION_MS) {
      return hold('unverified', 'second_independent_idle_read_missing');
    }
    observedFailure = [prior, latest];
    detection = 'missed_expected_reply_with_two_idle_reads';
  }

  const aed = eligibleForDispatch({ ...lane, expectedProgressBy: checkpoint.expectedProgressBy }, now);
  if (!aed.eligible || aed.projection.liveness !== 'STALLED') return hold('excluded', 'aed_lane_not_stalled');
  return {
    ...base, state: 'ready_for_observer_review', detection,
    candidateId: createHash('sha256').update(JSON.stringify([lane.workKey, binding.bindingEventId, checkpoint.eventId])).digest('hex'),
    bindingEventId: binding.bindingEventId, conversationId: binding.externalConversationId,
    targetUrl: binding.registeredConversationUrl, expectedProgressBy: checkpoint.expectedProgressBy,
    checkpointEventId: checkpoint.eventId, checkpointSourceRef: checkpoint.sourceRef, laneSourceRef: lane.sourceRef,
    lastVerifiedProgress: lastProgress,
    observations: observedFailure.map(({ observationId, observedAt, sourceRef, state }) => ({ observationId, observedAt, sourceRef, state })),
    nextStep: 'recheck exact thread and present proposed wake for explicit observer approval',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let input;
    if (process.argv.length === 4 && process.argv[2] === '--work-key') {
      const connectionString = process.env.AED_STALL_READ_DATABASE_URL;
      if (!connectionString) throw new Error('scoped_read_connection_required');
      const { default: pg } = await import('pg');
      const client = new pg.Client({ connectionString, statement_timeout: 10_000, connectionTimeoutMillis: 5_000 });
      await client.connect();
      try {
        await client.query('BEGIN READ ONLY');
        const sql = await readFile(new URL('../../db/verification/aed_chatgpt_stall_snapshot.sql', import.meta.url), 'utf8');
        input = (await client.query(sql, [ref.parse(process.argv[3])])).rows[0]?.snapshot;
      } finally {
        await client.end();
      }
    } else {
      if (process.argv.length !== 3) throw new Error('argument_count');
      input = JSON.parse(await readFile(process.argv[2], 'utf8'));
    }
    console.log(JSON.stringify(correlateChatgptStall(input)));
  } catch {
    console.error('Could not load private stall evidence. Use <private-evidence.json> or --work-key <registered key> with AED_STALL_READ_DATABASE_URL.');
    process.exitCode = 1;
  }
}
