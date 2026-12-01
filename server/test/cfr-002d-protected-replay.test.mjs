import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite/vector';
import Fastify from 'fastify';
import { DurableConversationStreamGateway } from '../dist/conversation-stream-gateway.js';
import { registerTestConversationReplayRoute } from '../dist/routes/conversation-replay-test.js';

const source = 'cfr_002d_local';
const provider = 'cfr_002d_synthetic_provider';
const eventType = 'response.output_text.delta';

async function installSchema(db) {
  for (const file of [
    '01_extensions.sql', '02_schema_core.sql', '03_schema_graph_rag.sql',
    '04_schema_agents_tasks.sql', '05_schema_decision_conflict.sql',
    '06_schema_manual_marketing_ticketing_glossary.sql', '07_schema_security_compliance_auth.sql',
    '08_indexes_constraints.sql', '14_conversational_continuity.sql',
  ]) {
    await db.exec(await readFile(new URL(`../../db/sql/v2/${file}`, import.meta.url), 'utf8'));
  }
}

async function createConversation(db, projectId, actorId, title) {
  const conversationId = randomUUID();
  const generationId = randomUUID();
  const messageId = randomUUID();
  await db.transaction(async tx => {
    await tx.query(`INSERT INTO comind.cm_conversation
      (conv_id, project_id, owner_actor_id, source, title) VALUES ($1, $2, $3, $4, $5)`,
    [conversationId, projectId, actorId, source, title]);
    await tx.query(`INSERT INTO comind.cm_message (msg_id, conv_id, role, content)
      VALUES ($1, $2, 'user', $3)`, [messageId, conversationId, title]);
    await tx.query(`INSERT INTO comind.cm_assistant_generation
      (generation_id, conv_id, user_msg_id, provider) VALUES ($1, $2, $3, $4)`,
    [generationId, conversationId, messageId, provider]);
  });
  return { conversationId, generationId };
}

function gatewayFor(db, conversation, deliver) {
  return new DurableConversationStreamGateway(async ({ event, generationId, localSequence }) => {
    await db.query(`SELECT comind.cm_record_conversation_capture_event(
      p_conv_id => $1, p_event_type => 'assistant_delta', p_role => 'assistant',
      p_content_delta => $2, p_generation_id => $3, p_source_system => $4,
      p_source_event_ref => $5, p_raw_payload => $6)`, [
      conversation.conversationId, event.payload.delta, generationId, provider,
      `provider:${event.providerResponseId}:direct:${localSequence}`,
      JSON.stringify({
        local_sequence: localSequence,
        provider_sequence: event.providerSequenceNumber,
        response_id: event.providerResponseId,
        event_type: event.providerEventType,
      }),
    ]);
  }, deliver);
}

function acceptedDelta(gateway, { generationId }, localSequence, delta) {
  return gateway.accept({ generationId, localSequence, event: {
    provider, providerEndpoint: 'local_fixture', providerEventType: eventType,
    providerSequenceNumber: localSequence, providerResponseId: `fixture-${generationId}`,
    observedAt: new Date().toISOString(), stage: 'direct', payload: { delta },
  } });
}

async function startReplayApp(db, identities) {
  const sessions = identities.map(identity => [randomBytes(32).toString('base64url'), identity]);
  const issuer = new Map(sessions);
  const app = Fastify({ forceCloseConnections: true });
  registerTestConversationReplayRoute(app, {
    authenticate: async bearer => issuer.get(bearer) ?? null,
    query: (sql, params) => db.transaction(async tx => {
      await tx.exec('SET TRANSACTION READ ONLY');
      await tx.exec('SET LOCAL ROLE cfr_replay_test_reader');
      return tx.query(sql, params);
    }),
  });
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });

  function read({ conversationId, generationId }, after, token, headers = {}) {
    const path = `/api/cfr-002d/conversations/${conversationId}/turns/${generationId}/events`;
    return fetch(`${origin}${path}?after=${after}`, {
      headers: token ? { ...headers, Authorization: `Bearer ${token}` } : headers,
    });
  }

  return { app, read, tokens: sessions.map(([token]) => token) };
}

async function ledgerSnapshot(db) {
  const { rows } = await db.query(`SELECT capture_event_id, conv_id, generation_id, event_sha256
    FROM comind.cm_conversation_capture_event ORDER BY conv_id, sequence_no`);
  return rows;
}

test('protected CFR replay survives interruption and a fresh session with exact owner isolation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'comind-cfr-protected-replay-'));
  const options = { extensions: { citext, pgcrypto, pg_trgm, vector }, relaxedDurability: false };
  const database = join(directory, 'postgres');
  let db;
  let app;
  t.after(async () => {
    await app?.close();
    await db?.close();
    await rm(directory, { recursive: true, force: true });
  });

  db = await PGlite.create(database, options);
  const { rows: [version] } = await db.query("SELECT current_setting('server_version_num')::int AS number");
  assert.equal(Math.floor(version.number / 10000), 17);
  await installSchema(db);
  await db.exec(`CREATE ROLE cfr_replay_test_reader NOLOGIN;
    GRANT USAGE ON SCHEMA comind TO cfr_replay_test_reader;
    GRANT SELECT ON comind.cm_conversation, comind.cm_assistant_generation,
      comind.cm_conversation_capture_event TO cfr_replay_test_reader;`);

  const projectId = randomUUID();
  const differentProjectId = randomUUID();
  const actorA = randomUUID();
  const actorB = randomUUID();
  const owners = [{ actorId: actorA, projectId }, { actorId: actorB, projectId }];
  await db.query(`INSERT INTO comind.cm_project (project_id, title)
    VALUES ($1, 'CFR replay'), ($2, 'Separate project')`, [projectId, differentProjectId]);
  await db.query(`INSERT INTO comind.cm_actor (actor_id, kind) VALUES ($1, 'person'), ($2, 'person')`, [actorA, actorB]);
  const a = await createConversation(db, projectId, actorA, 'Synthetic owner A');
  const b = await createConversation(db, projectId, actorB, 'Synthetic owner B');

  let acknowledgement = 0;
  let interruptedDeliveries = 0;
  const aGateway = gatewayFor(db, a, receipt => {
    if (receipt.localSequence === 1) {
      acknowledgement = receipt.localSequence;
      return;
    }
    interruptedDeliveries++;
    throw new Error('Synthetic client disconnected after acknowledgement');
  });
  const bGateway = gatewayFor(db, b);
  await acceptedDelta(aGateway, a, 1, 'A: acknowledged');
  await acceptedDelta(aGateway, a, 2, 'A: durable after disconnect');
  await acceptedDelta(aGateway, a, 3, 'A: next durable event');
  await acceptedDelta(bGateway, b, 1, 'B: private durable event');
  assert.equal(acknowledgement, 1);
  assert.equal(interruptedDeliveries, 2);
  const before = await ledgerSnapshot(db);
  assert.equal(before.length, 4);

  const first = await startReplayApp(db, owners);
  app = first.app;
  const [firstA, firstB] = first.tokens;
  const firstRead = await first.read(a, acknowledgement, firstA);
  assert.equal(firstRead.status, 200);
  assert.equal(firstRead.headers.get('cache-control'), 'private, no-store');
  const beforeRestart = await firstRead.json();
  assert.equal(beforeRestart.generationId, a.generationId);
  assert.equal(beforeRestart.lastLocalSequence, 3);
  assert.deepEqual(beforeRestart.receipts.map(receipt => receipt.localSequence), [2, 3]);
  assert.deepEqual(beforeRestart.receipts.map(receipt => receipt.delta), ['A: durable after disconnect', 'A: next durable event']);
  assert.equal((await first.read(a, acknowledgement, firstB)).status, 404);

  // Lose the reader and its session before recording the newly read acknowledgement.
  await first.app.close();
  app = undefined;
  await db.close();
  db = undefined;
  await assert.rejects(first.read(a, acknowledgement, firstA));
  db = await PGlite.create(database, options);
  assert.deepEqual(await ledgerSnapshot(db), before);

  const restarted = await startReplayApp(db, [...owners, { actorId: actorA, projectId: differentProjectId }]);
  app = restarted.app;
  const [freshA, freshB, wrongProject] = restarted.tokens;
  const resumed = await restarted.read(a, acknowledgement, freshA);
  assert.equal(resumed.status, 200);
  assert.deepEqual(await resumed.json(), beforeRestart);

  const bRead = await restarted.read(b, 0, freshB);
  assert.equal(bRead.status, 200);
  assert.deepEqual((await bRead.json()).receipts.map(receipt => receipt.delta), ['B: private durable event']);
  for (const [target, token] of [
    [a, freshB], [b, freshA], [a, wrongProject],
    [{ ...a, generationId: b.generationId }, freshA],
    [{ ...a, generationId: randomUUID() }, freshA],
  ]) {
    const denied = await restarted.read(target, 0, token);
    assert.equal(denied.status, 404);
    assert.deepEqual(await denied.json(), { error: 'Replay not found' });
  }
  assert.equal((await restarted.read(a, 0, firstA)).status, 401);
  assert.equal((await restarted.read(a, 0, null, { 'x-actor-id': actorA })).status, 401);
  assert.equal((await restarted.read(a, 4, freshA)).status, 409);
  assert.equal((await restarted.read(a, '1e0', freshA)).status, 400);

  assert.deepEqual((await (await restarted.read(a, 2, freshA)).json()).receipts.map(receipt => receipt.localSequence), [3]);
  assert.deepEqual((await (await restarted.read(a, 3, freshA)).json()).receipts, []);
  const after = await ledgerSnapshot(db);
  assert.deepEqual(after, before);
  t.diagnostic(`PostgreSQL ${version.number}, four immutable capture events, zero replay writes, receipt SHA-256 ${createHash('sha256').update(JSON.stringify(beforeRestart)).digest('hex')}`);
});
