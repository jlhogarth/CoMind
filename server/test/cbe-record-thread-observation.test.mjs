import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { captureSchema, compileObservationSql, observationReadbackSql, verifyObservationReceipt } from '../scripts/cbe-record-thread-observation.mjs';

const fixture = () => {
  const conversationId = randomUUID();
  return { captureId: randomUUID(), workKey: 'OBS-TEST', observedAt: new Date(Date.now() - 1000).toISOString(),
    bindingEventId: randomUUID(), conversationId, observedConversationUrl: `https://chatgpt.com/c/${conversationId}`,
    userMessageId: randomUUID(), assistantMessageId: randomUUID(), state: 'completed',
    readerEvidenceRef: `cua:thread-observation:${randomUUID()}` };
};

test('strict capture rejects authority fields, transcript, foreign URLs and incomplete identity', () => {
  for (const mutate of [
    f => { f.actorType = 'human'; }, f => { f.approved = true; }, f => { f.transcript = 'private'; },
    f => { f.observedConversationUrl = `https://chatgpt.com/c/${randomUUID()}`; },
    f => { f.observedConversationUrl += '?token=secret'; },
    f => { f.userMessageId = null; }, f => { f.assistantMessageId = null; },
  ]) { const f = fixture(); mutate(f); assert.equal(captureSchema.safeParse(f).success, false); }
});

test('unavailable capture preserves missing identities without inventing message IDs', () => {
  const f = fixture(); Object.assign(f, { state: 'unavailable', userMessageId: null, assistantMessageId: null,
    unavailableReason: 'message_identity_unavailable' });
  assert.equal(captureSchema.safeParse(f).success, true);
  f.userMessageId = randomUUID(); assert.equal(captureSchema.safeParse(f).success, false);
});

test('SQL is fixed to nonconsequential agent verification and serializes against binding writers', () => {
  const sql = compileObservationSql(fixture());
  assert.match(sql, /lane-conversation:/); assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /'verification','CBE-OBS-001'/); assert.match(sql, /NULL,NULL,NULL,'chatgpt'/);
  assert.match(sql, /observed_at,false/); assert.doesNotMatch(sql, /human_update|authorization|GRANT |CREATE FUNCTION/i);
});

test('readback rejects missing or duplicate receipts', () => {
  assert.throws(() => verifyObservationReceipt(fixture(), []), /receipt_readback_mismatch/);
  assert.throws(() => verifyObservationReceipt(fixture(), [{}, {}]), /receipt_readback_mismatch/);
});

const pgUrl = process.env.CBE_OBSERVATION_ISOLATED_DATABASE_URL;
const pgliteModule = process.env.CBE_OBSERVATION_PGLITE_MODULE;
test('isolated SQL: replay, lost acknowledgment, conflicts, rebind, freshness, foreign binding and no authority creation',
  { skip: !pgUrl && !pgliteModule }, async () => {
    let db;
    if (pgliteModule) { const { PGlite } = await import(pgliteModule); db = new PGlite(); }
    else { const { Client } = await import('pg'); db = new Client({ connectionString: pgUrl }); await db.connect(); }
    const exec = sql => db.exec ? db.exec(sql) : db.query(sql);
    try {
      // Dedicated synthetic database only. The production RunBook event writer
      // below is extracted unchanged from the canonical foundation migration.
      await exec(`CREATE SCHEMA comind_pm;
        CREATE TABLE comind_pm.pm_projects(id uuid PRIMARY KEY, project_key text);
        CREATE TABLE comind_pm.pm_work_items(id uuid PRIMARY KEY,project_id uuid,work_key text,status text);
        CREATE TABLE comind_pm.pm_events(id uuid DEFAULT gen_random_uuid(), project_id uuid, work_item_id uuid,
          event_type text,actor text,actor_type text,source_system text,source_ref text,summary text,result_summary text,
          outcome text,next_action text,status_from text,status_to text,details jsonb,evidence jsonb,
          occurred_at timestamptz,consequential boolean);
        CREATE TABLE comind_pm.synthetic_binding(value jsonb);
        CREATE FUNCTION comind_pm.resolve_lane_conversation_binding(text) RETURNS jsonb LANGUAGE sql AS
          'SELECT value FROM comind_pm.synthetic_binding';
        INSERT INTO comind_pm.pm_projects VALUES(gen_random_uuid(),'COMIND');
        INSERT INTO comind_pm.pm_work_items SELECT gen_random_uuid(),id,'OBS-TEST','in_progress' FROM comind_pm.pm_projects;`);
      const migration = await readFile(new URL('../../db/migrations/20261016_001_durable_runbook_foundation.sql', import.meta.url), 'utf8');
      await exec(migration.match(/create or replace function comind_pm.record_runbook_event\([\s\S]*?\$\$;/i)[0]);
      const f = fixture();
      const bind = async input => {
        const binding = { status: 'active', executionSurface: 'chatgpt', bindingEventId: input.bindingEventId,
          externalConversationId: input.conversationId, registeredConversationUrl: `https://chatgpt.com/c/${input.conversationId}` };
        await exec('DELETE FROM comind_pm.synthetic_binding');
        await db.query('INSERT INTO comind_pm.synthetic_binding VALUES($1::jsonb)', [JSON.stringify(binding)]);
      };
      const count = async () => +(await db.query('SELECT count(*) AS n FROM comind_pm.pm_events')).rows[0].n;
      const rejected = async (input, message) => {
        const before = await count();
        await assert.rejects(exec(compileObservationSql(input)), message);
        await exec('ROLLBACK'); assert.equal(await count(), before);
      };
      await bind(f);
      await exec(compileObservationSql(f)); // Intentionally discard acknowledgment.
      const first = (await db.query(observationReadbackSql(f))).rows;
      assert.ok(verifyObservationReceipt(f, first)); assert.equal(await count(), 1);
      await exec(compileObservationSql(f));
      assert.equal(verifyObservationReceipt(f, (await db.query(observationReadbackSql(f))).rows), first[0].eventId);
      assert.equal(await count(), 1);
      await rejected({ ...f, state: 'idle' }, /observation_replay_conflict/);
      await rejected({ ...f, bindingEventId: randomUUID() }, /observation_binding_changed/);
      await rejected({ ...f, captureId: randomUUID(), observedAt: new Date(Date.now() + 60000).toISOString() }, /observation_not_fresh/);
      await rejected({ ...f, captureId: randomUUID(), observedAt: new Date(Date.now() - 16 * 60000).toISOString() }, /observation_not_fresh/);
      const other = fixture(); await bind(other);
      await rejected(f, /observation_binding_changed/);
      await bind(f);
      const unavailable = { ...f, captureId: randomUUID(), state: 'unavailable', userMessageId: null,
        assistantMessageId: null, unavailableReason: 'message_identity_unavailable' };
      await exec(compileObservationSql(unavailable)); assert.equal(await count(), 2);
      const events = (await db.query('SELECT * FROM comind_pm.pm_events')).rows;
      for (const e of events) {
        assert.equal(e.actor_type, 'agent'); assert.equal(e.event_type, 'verification');
        assert.equal(e.consequential, false); assert.equal(e.status_to, null); assert.equal(e.next_action, null);
        assert.equal(e.details.aedStallEvidence.kind, 'visible_thread_readback');
      }
      assert.equal((await db.query('SELECT status FROM comind_pm.pm_work_items')).rows[0].status, 'in_progress');
      const tampered = structuredClone(first); tampered[0].details.operatorCapture.unattendedCollector = true;
      assert.throws(() => verifyObservationReceipt(f, tampered), /receipt_readback_mismatch/);
      if (pgUrl && !pgliteModule) {
        const { Client } = await import('pg');
        const a = new Client({ connectionString: pgUrl });
        const b = new Client({ connectionString: pgUrl });
        await a.connect(); await b.connect();
        try {
          const concurrent = { ...f, captureId: randomUUID() };
          await Promise.all([a.query(compileObservationSql(concurrent)), b.query(compileObservationSql(concurrent))]);
          assert.equal(await count(), 3);
          assert.ok(verifyObservationReceipt(concurrent, (await db.query(observationReadbackSql(concurrent))).rows));
        } finally { await a.end(); await b.end(); }
      }
    } finally { if (db.close) await db.close(); else await db.end(); }
  });
