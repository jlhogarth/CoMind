import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { chromium, type Page } from 'playwright';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { normalizeChatgptConversationUrl } from './chatgpt-handoff.js';

// The controller supplies a verified human intake receipt, never browser-derived identity.
const id = z.uuid();
const request = z.strictObject({
  bindingEventId: id, requestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  previousUserMessageId: id, expectedProgressBy: z.iso.datetime({ offset: true }),
});
const active = z.object({ status: z.literal('active'), executionSurface: z.literal('chatgpt'),
  bindingEventId: id, externalConversationId: id, registeredConversationUrl: z.string() });
type Turn = { userMessageId: string; previousUserMessageId: string; baselineAssistantMessageId: string | null;
  conversationUrl: string; digest: string };
const fail = (reason: string): never => { throw new Error(reason); };

export async function readVisibleOrigin(page: Page, target: string): Promise<Turn> {
  if (normalizeChatgptConversationUrl(page.url()) !== target) fail('wrong_thread');
  await page.getByTestId('accounts-profile-button').first().waitFor({ state: 'visible', timeout: 8000 });
  await page.locator('[data-message-author-role="user"]').last().waitFor({state:'visible',timeout:8000});
  const turn = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-message-author-role]'))
      .filter(el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible');
    const users = rows.filter(el => el.dataset.messageAuthorRole === 'user');
    const current = users.at(-1);
    const prior = users.at(-2);
    if (!current || !prior || !current.innerText.trim() || !current.dataset.messageId ||
        users.filter(el => el.dataset.messageId === current.dataset.messageId).length !== 1) return null;
    const between = rows.slice(rows.indexOf(prior) + 1, rows.indexOf(current))
      .filter(el => el.dataset.messageAuthorRole === 'assistant');
    if (between.length > 1 || (between.length && !between[0].dataset.messageId)) return null;
    return { userMessageId: current.dataset.messageId, previousUserMessageId: prior.dataset.messageId,
      baselineAssistantMessageId: between[0]?.dataset.messageId ?? null, text: current.innerText, url: location.href };
  });
  if (!turn || normalizeChatgptConversationUrl(turn.url) !== target ||
      normalizeChatgptConversationUrl(page.url()) !== target) throw new Error('origin_unavailable');
  return { userMessageId: id.parse(turn.userMessageId), previousUserMessageId: id.parse(turn.previousUserMessageId),
    baselineAssistantMessageId: id.nullable().parse(turn.baselineAssistantMessageId), conversationUrl: target,
    digest: createHash('sha256').update(turn.text.replace(/\s+/g, ' ').trim()).digest('hex') };
}

export async function readProfileTurn(profile: string, target: string) {
  const context = await chromium.launchPersistentContext(profile, { headless: process.env.CBE_HEADLESS !== 'false' });
  try {
    const page = await context.newPage();
    const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30000 });
    if (!response?.ok()) fail('thread_unavailable');
    return await readVisibleOrigin(page, target);
  } finally { await context.close(); }
}

async function intake(db: PoolClient, work: string, event: string) {
  const { rows } = await db.query(`SELECT e.actor, e.occurred_at, e.details->'aedOriginIntake' AS intake,
      comind_pm.resolve_lane_conversation_binding(w.work_key) AS binding
    FROM comind_pm.pm_events e JOIN comind_pm.pm_work_items w ON e.work_item_id=w.id
    JOIN comind_pm.pm_projects p ON p.id=e.project_id AND w.project_id=p.id
    WHERE p.project_key='COMIND' AND w.work_key=$1 AND w.status IN ('open','ready','in_progress','stalled')
    AND e.id=$2 AND e.event_type='human_update' AND e.actor_type='human' AND e.source_system='chatgpt'
    AND NULLIF(trim(e.actor),'') IS NOT NULL AND NULLIF(trim(e.source_ref),'') IS NOT NULL`, [work,event]);
  if (rows.length !== 1) fail('verified_intake_required');
  const input = request.parse(rows[0].intake);
  const binding = active.parse(rows[0].binding);
  if (binding.bindingEventId !== input.bindingEventId ||
      binding.registeredConversationUrl !== 'https://chatgpt.com/c/' + binding.externalConversationId) fail('rebound');
  return { binding, input, actor: rows[0].actor, at: rows[0].occurred_at };
}

export async function captureOrigin(pool: Pool, work: string, event: string, read: (target:string)=>Promise<Turn>) {
  id.parse(event);
  const ref = 'aed-intake:' + event;
  const lookup = async (db: PoolClient) => (await db.query(`SELECT e.id,e.actor,e.actor_type,e.event_type,
    e.source_ref,e.details,w.work_key FROM comind_pm.pm_events e
    JOIN comind_pm.pm_projects p ON e.project_id=p.id
    JOIN comind_pm.pm_work_items w ON w.id=e.work_item_id AND w.project_id=p.id
    WHERE p.project_key='COMIND' AND e.source_system='chatgpt' AND e.source_ref IN ($1,$2)
    ORDER BY e.source_ref`, [ref,ref+':deadline'])).rows;
  const first = await pool.connect();
  const source = await intake(first,work,event).finally(()=>first.release());
  const {binding,input,actor} = source;
  const inspect = async (db:PoolClient) => {
    const rows = await lookup(db);
    if (!rows.length) return null;
    const [a,b] = rows;
    const data = a.details?.aedStallEvidence?.data;
    const common = {workKey:work,bindingEventId:binding.bindingEventId,conversationId:binding.externalConversationId,
      userMessageId:id.parse(data?.userMessageId)};
    const expected = {kind:'origin_request',data:{...common,observedConversationUrl:binding.registeredConversationUrl}};
    const checkpoint = {kind:'expected_progress',data:{...common,originRequestEventId:a.id,
      expectedProgressBy:input.expectedProgressBy,
      baselineAssistantMessageId:id.nullable().parse(b?.details?.aedStallEvidence?.data?.baselineAssistantMessageId)}};
    if (rows.length!==2 || a.source_ref!==ref || b.source_ref!==ref+':deadline' || a.actor!==actor ||
        a.actor_type!=='human' || a.event_type!=='human_update' || b.actor_type!=='agent' ||
        b.actor!=='AED' || b.event_type!=='verification' || rows.some(row=>row.work_key!==work) ||
        !isDeepStrictEqual(a.details,{aedStallEvidence:expected}) ||
        !isDeepStrictEqual(b.details,{aedStallEvidence:checkpoint})) fail('receipt_conflict');
    return {originId:a.id,checkpointId:b.id};
  };
  const probe = await pool.connect();
  const prior = await inspect(probe).finally(()=>probe.release());
  if (prior) return prior;
  // Expired admissions may be reconciled but cannot start new browser work.
  const now = Date.now();
  if (+source.at > now || now - +source.at > 900000 || Date.parse(input.expectedProgressBy) <= now)
    fail('intake_expired');
  const turn = await read(binding.registeredConversationUrl);
  if (turn.digest!==input.requestSha256 || turn.previousUserMessageId!==input.previousUserMessageId ||
      turn.userMessageId===input.previousUserMessageId || turn.conversationUrl!==binding.registeredConversationUrl)
    fail('turn_mismatch');
  const common = {workKey:work,bindingEventId:binding.bindingEventId,conversationId:binding.externalConversationId,
    userMessageId:id.parse(turn.userMessageId)};
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout='4s'");
    for (const key of ['lane-conversation:'+work,ref,'aed-turn:'+common.conversationId+':'+common.userMessageId])
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);
    if (!isDeepStrictEqual(source,await intake(db,work,event))) fail('intake_changed');
    if (!await inspect(db)) {
      // Order against subsequent typed requests so a delayed capture cannot replace the newest deadline.
      const newer = await db.query(`SELECT 1 FROM comind_pm.pm_events e
        JOIN comind_pm.pm_work_items w ON w.id=e.work_item_id
        JOIN comind_pm.pm_projects p ON p.id=e.project_id
        WHERE p.project_key='COMIND' AND w.work_key=$1 AND e.id<>$2 AND e.occurred_at >=
          (SELECT occurred_at FROM comind_pm.pm_events WHERE id=$2)
        AND ((e.actor_type='human' AND e.event_type='human_update' AND e.details ? 'aedOriginIntake') OR e.details#>>'{aedStallEvidence,kind}' IN ('origin_request','expected_progress'))
        LIMIT 1`,[work,event]);
      if (newer.rowCount) fail('superseded_intake');
      const check = await db.query(`SELECT $1::timestamptz BETWEEN clock_timestamp()-interval '15 minutes'
        AND clock_timestamp() AND $2::timestamptz>clock_timestamp() AND NOT EXISTS (
        SELECT 1 FROM comind_pm.pm_events WHERE details#>>'{aedStallEvidence,kind}'='origin_request'
        AND details#>>'{aedStallEvidence,data,conversationId}'=$3
        AND details#>>'{aedStallEvidence,data,userMessageId}'=$4) AS ok`,
        [source.at,input.expectedProgressBy,common.conversationId,common.userMessageId]);
      if (!check.rows[0].ok) fail('stale_or_duplicate');
      const append = async (human:boolean,kind:string,data:object) => (await db.query(`SELECT
        comind_pm.record_runbook_event('COMIND',$1,$2,$3,$4,$5,NULL,'informational',
        NULL,NULL,NULL,'chatgpt',$6,$7::jsonb,'[]'::jsonb,clock_timestamp(),false) AS id`,
        [human?'human_update':'verification',human?actor:'AED',kind,work,human?'human':'agent',
          human?ref:ref+':deadline',JSON.stringify({aedStallEvidence:{kind,data}})])).rows[0].id;
      const originRequestEventId = await append(true,'origin_request',{...common,observedConversationUrl:turn.conversationUrl});
      await append(false,'expected_progress',{...common,originRequestEventId,expectedProgressBy:input.expectedProgressBy,
        baselineAssistantMessageId:id.nullable().parse(turn.baselineAssistantMessageId)});
    }
    const checked = await inspect(db);
    if (!checked) fail('missing_receipt');
    await db.query('COMMIT');
  } catch(error) { await db.query('ROLLBACK').catch(()=>{}); throw error; }
  finally { db.release(); }
  const verify = await pool.connect();
  try { return await inspect(verify) ?? fail('missing_receipt'); } finally { verify.release(); }
}
