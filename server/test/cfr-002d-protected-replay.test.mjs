import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite/vector';
import Fastify from 'fastify';
import {
  createDecisionReconsiderationRecord,
  createDecisionReconsiderationReviewRequest,
  evaluateDecisionReconsiderationTrigger,
  verifyDecisionReconsiderationRecord,
} from '../dist/continuity/reconsideration.js';
import { projectReplayDecisionReview } from '../dist/continuity/replay-decision-review.js';
import { DurableConversationStreamGateway } from '../dist/conversation-stream-gateway.js';
import { registerTestConversationReplayRoute } from '../dist/routes/conversation-replay-test.js';

const source = 'cfr_002d_local';
const provider = 'cfr_002d_synthetic_provider';
const eventType = 'response.output_text.delta';
const guidance = 'https://docs.github.com/en/actions/how-tos/troubleshoot-workflows';
const scheduledRun = 'https://github.com/jlhogarth/CoMind/actions/runs/46577285323';
const decisionRef = 'decision:runbook-scheduler-reliability';
const triggerId = 'trigger:scheduled-receipt-over-grace';
const conditionId = 'condition:observation-delay';
const metricRef = 'metric:receipt-delay-from-due-slot';
const observedAt = '2026-12-01T04:39:40.946Z';
const evaluationTime = '2026-12-01T05:10:00.000Z';

function schedulerDecision(checkpointId) {
  return createDecisionReconsiderationRecord({
    scopeSemanticKey: 'scope:cfr-decision-recovery-scheduler', checkpointId, decisionRef,
    selectedOptionRef: 'alternative:sole-github-schedule',
    rationaleRefs: ['rationale:configured-weekly-workflow'],
    analysis: {
      supportRefs: ['rationale:configured-weekly-workflow'], defeatRefs: [guidance],
      choosingCostRefs: ['risk:delayed-measurement'], rejectingCostRefs: ['cost:operator-follow-up'],
    },
    rejectedAlternatives: [{
      alternativeRef: 'alternative:retain-existing-independent-check',
      rejectionReasonRefs: ['rationale:initial-assumption-of-timely-schedule'],
    }],
    authorityEvidenceRefs: ['authority:synthetic-test-operator'],
    policyRefs: ['policy:drb-slot-thirty-minute-grace'],
    triggers: [{
      triggerId, targetAlternativeRefs: ['alternative:retain-existing-independent-check'],
      conditions: [{ conditionId, kind: 'threshold', metricRef, operator: 'gte', threshold: 30, unitRef: 'minutes' }],
      matchPolicy: 'all', evidenceRefs: [guidance], sourceRef: decisionRef,
      createdAt: '2026-11-30T14:00:00.000Z', status: 'current',
    }],
  });
}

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

  function readDecision({ conversationId, generationId }, token, extraQuery = '') {
    const path = `/api/cfr-002d/conversations/${conversationId}/turns/${generationId}/events`;
    return fetch(`${origin}${path}?view=decision-review${extraQuery}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  }

  return { app, origin, read, readDecision, tokens: sessions.map(([token]) => token) };
}

async function ledgerSnapshot(db) {
  const { rows } = await db.query(`SELECT capture_event_id, conv_id, generation_id, event_sha256
    FROM comind.cm_conversation_capture_event ORDER BY conv_id, sequence_no`);
  return rows;
}

test('protected replay recovers a research-backed decision and routes contradictory evidence to review', async t => {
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
  const a = await createConversation(db, projectId, actorA, 'Synthetic scheduler decision');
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
  const original = schedulerDecision(`checkpoint:${a.generationId}`);
  await acceptedDelta(aGateway, a, 1, JSON.stringify(original));
  await acceptedDelta(bGateway, b, 1, 'B: private durable event');
  assert.equal(acknowledgement, 1);

  const first = await startReplayApp(db, owners);
  app = first.app;
  const [firstA, firstB] = first.tokens;
  const firstRead = await first.read(a, 0, firstA);
  assert.equal(firstRead.status, 200);
  assert.equal(firstRead.headers.get('cache-control'), 'private, no-store');
  const beforeRestart = await firstRead.json();
  assert.equal(beforeRestart.generationId, a.generationId);
  assert.equal(beforeRestart.lastLocalSequence, 1);
  const checkpoint = JSON.parse(beforeRestart.receipts[0].delta);
  assert.equal(verifyDecisionReconsiderationRecord(checkpoint), true);
  assert.equal(evaluateDecisionReconsiderationTrigger(checkpoint, triggerId, [], evaluationTime).status, 'UNRESOLVED');
  assert.equal((await first.read(a, acknowledgement, firstB)).status, 404);
  const awaiting = await first.readDecision(a, firstA);
  assert.equal(awaiting.status, 200);
  assert.equal((await awaiting.json()).state, 'awaiting_evidence');

  const consoleOrigin = process.env.CFR_002D_CONSOLE_TEST_ORIGIN;
  let browser;
  if (consoleOrigin) {
    const { openReplayBrowser } = await import('./cfr-002d-console-browser.mjs');
    browser = await openReplayBrowser(t, consoleOrigin, a);
    browser.useSession(first.origin, firstA);
    await browser.read('Load saved events', 'Saved response recovered.', 1);
    assert.deepEqual(JSON.parse((await browser.contents())[0]), checkpoint);
  }

  // The reader is down while the gateway durably captures the later evidence.
  await first.app.close();
  app = undefined;
  await browser?.read('Replay new events', 'Replay could not be read. Try again.', 1);
  const observation = {
    observationId: 'observation:drb-november-30-late-receipt', triggerId, conditionId,
    assertionMode: 'explicit_evidence', disposition: 'observed', observedAt,
    value: {
      kind: 'threshold', metricRef, unitRef: 'minutes',
      value: (Date.parse(observedAt) - Date.parse('2026-11-30T14:00:00.000Z')) / 60_000,
    }, evidenceRefs: [scheduledRun], sourceRef: scheduledRun,
  };
  const uncertainty = 'One late observation establishes a missed grace window. Future schedule reliability and the cause of delay remain uncertain.';
  await acceptedDelta(aGateway, a, 2, JSON.stringify(observation));
  await acceptedDelta(aGateway, a, 3, JSON.stringify({ uncertainty }));
  assert.equal(interruptedDeliveries, 2);
  const before = await ledgerSnapshot(db);
  assert.equal(before.length, 4);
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
  const replay = await resumed.json();
  assert.equal(replay.generationId, beforeRestart.generationId);
  assert.deepEqual(replay.receipts.map(receipt => receipt.localSequence), [2, 3]);
  const [recoveredObservation, recoveredContext] = replay.receipts.map(receipt => JSON.parse(receipt.delta));
  assert.deepEqual(recoveredObservation, observation);
  assert.equal(recoveredContext.uncertainty, uncertainty);
  const reconstructed = await restarted.read(a, 0, freshA);
  assert.equal(reconstructed.status, 200);
  const reconstructedReceipts = (await reconstructed.json()).receipts;
  const resumedCheckpoint = JSON.parse(reconstructedReceipts[0].delta);
  assert.deepEqual(resumedCheckpoint, checkpoint);
  const evaluated = evaluateDecisionReconsiderationTrigger(resumedCheckpoint, triggerId, [recoveredObservation], evaluationTime);
  const review = createDecisionReconsiderationReviewRequest(resumedCheckpoint, evaluated);
  assert.equal(evaluated.status, 'SATISFIED');
  assert.equal(review.authorityMode, 'requires_independent_review');
  assert.equal(review.automaticDecisionChange, false);
  assert.equal(resumedCheckpoint.selectedOptionRef, 'alternative:sole-github-schedule');
  assert.ok(review.evidenceRefs.includes(guidance));
  assert.ok(review.evidenceRefs.includes(scheduledRun));

  const decisionResponse = await restarted.readDecision(a, freshA);
  assert.equal(decisionResponse.status, 200);
  assert.equal(decisionResponse.headers.get('cache-control'), 'private, no-store');
  const decision = await decisionResponse.json();
  assert.equal(decision.state, 'independent_review_required');
  assert.equal(decision.recordDigest, checkpoint.recordDigest);
  assert.equal(decision.checkpointId, checkpoint.checkpointId);
  assert.equal(decision.selectedOptionRef, checkpoint.selectedOptionRef);
  assert.equal(decision.uncertainty, uncertainty);
  assert.equal(decision.observedAt, observedAt);
  assert.ok(decision.evidenceRefs.includes(scheduledRun));
  assert.equal(decision.review.automaticDecisionChange, false);
  assert.equal(decision.review.authorityMode, 'requires_independent_review');
  assert.deepEqual(await (await restarted.readDecision(a, freshA)).json(), decision);
  assert.equal((await restarted.readDecision(a, freshB)).status, 404);
  assert.equal((await restarted.readDecision(a, wrongProject)).status, 404);
  assert.equal((await restarted.readDecision(a, firstA)).status, 401);
  assert.equal((await restarted.readDecision(a, null)).status, 401);
  assert.equal((await restarted.readDecision(a, freshA, '&after=1')).status, 400);
  assert.equal((await restarted.readDecision(b, freshB)).status, 409);

  if (browser) {
    browser.useSession(restarted.origin, freshA);
    await browser.read('Replay new events', 'Saved response recovered.', 3);
    const evidence = (await browser.contents()).map(JSON.parse);
    assert.deepEqual(evidence, [checkpoint, observation, { uncertainty }]);
    await browser.read('Replay new events', 'No new saved events.', 3);
    browser.useSession(restarted.origin, freshB);
    await browser.read('Replay new events', 'Saved response is unavailable for this account.', 0);
    browser.useSession(restarted.origin, freshA);
    await browser.reload();
    await browser.read('Load saved events', 'Saved response recovered.', 3);
    await browser.verify();
  }

  const fullReviewReceipts = (await (await restarted.read(a, 0, freshA)).json()).receipts;
  const alteredCheckpoint = {
    ...fullReviewReceipts[0],
    delta: JSON.stringify({ ...checkpoint, selectedOptionRef: 'alternative:unverified' }),
  };
  assert.equal(projectReplayDecisionReview(a.generationId, [alteredCheckpoint, ...fullReviewReceipts.slice(1)]), null);
  assert.equal(projectReplayDecisionReview(b.generationId, fullReviewReceipts), null);
  assert.equal(projectReplayDecisionReview(a.generationId, fullReviewReceipts.slice(0, 2)).state, 'awaiting_evidence');
  assert.equal(projectReplayDecisionReview(a.generationId, [fullReviewReceipts[0], fullReviewReceipts[2]]), null);
  const belowThreshold = {
    ...fullReviewReceipts[1],
    delta: JSON.stringify({ ...recoveredObservation, value: { ...recoveredObservation.value, value: 5 } }),
  };
  const unresolved = projectReplayDecisionReview(a.generationId, [fullReviewReceipts[0], belowThreshold, fullReviewReceipts[2]]);
  assert.equal(unresolved.state, 'trigger_unresolved');
  assert.equal(unresolved.review, null);
  assert.equal(projectReplayDecisionReview(a.generationId, [...fullReviewReceipts.slice(0, 2), { ...fullReviewReceipts[2], delta: '{' }]), null);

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

  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;`);
  await db.exec(await readFile(new URL('../../db/operations/cfr_002d_test_replay_install.sql', import.meta.url), 'utf8'));
  await db.query("UPDATE comind.cm_project SET slug='cfr-002d-hosted-test' WHERE project_id=$1", [projectId]);
  const authOwner = randomUUID();
  await db.query("UPDATE comind.cm_actor SET meta=jsonb_build_object('cfr_test_auth_user_id',$2::text) WHERE actor_id=$1", [actorA, authOwner]);
  await db.query("UPDATE comind.cm_conversation SET source='cfr_002d_hosted_test' WHERE conv_id=$1", [a.conversationId]);
  const scopedRead = async (role, identity, target) => db.transaction(async tx => {
    assert.ok(['anon', 'authenticated'].includes(role));
    await tx.exec('SET TRANSACTION READ ONLY');
    await tx.exec('SET LOCAL ROLE ' + role);
    await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [identity]);
    const { rows: [record] } = await tx.query('SELECT public.operator_cfr_test_replay($1,$2) AS data',
      [target.conversationId, target.generationId]);
    return record.data;
  });
  assert.deepEqual((await scopedRead('authenticated', authOwner, a)).receipts, reconstructedReceipts);
  assert.equal(await scopedRead('authenticated', randomUUID(), a), null);
  assert.equal(await scopedRead('authenticated', authOwner, b), null);
  assert.equal(await scopedRead('authenticated', authOwner, { ...a, generationId: b.generationId }), null);
  await assert.rejects(scopedRead('anon', '', a), error => error.code === '42501');

  // This is a fixture disposition, with its synthetic authority explicit in the export.
  const packet = {
    version: 1, caseRef: decisionRef, decision: resumedCheckpoint,
    sources: [guidance, scheduledRun], basis: review.evidenceRefs,
    observation: recoveredObservation, uncertainty: recoveredContext.uncertainty,
    disposition: { action: 'defer', authorityRef: 'authority:synthetic-test-operator', environment: 'isolated-test' },
  };
  const bytes = JSON.stringify(packet);
  const exportPath = join(directory, 'private-decision-export.json');
  await writeFile(exportPath, bytes, { flag: 'wx', mode: 0o600 });
  assert.equal((await stat(exportPath)).mode & 0o077, 0);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const readback = await readFile(exportPath);
  assert.equal(createHash('sha256').update(readback).digest('hex'), digest);
  assert.deepEqual(JSON.parse(readback), packet);
  t.diagnostic(`PostgreSQL ${version.number}, four immutable capture events, zero replay writes, independent review required, private fixture export SHA-256 ${digest}`);
});
