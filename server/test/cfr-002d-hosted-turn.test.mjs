import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { vector } from '@electric-sql/pglite/vector';

const databaseOptions = { extensions: { citext, pgcrypto, pg_trgm, vector }, relaxedDurability: false };
const workerFile = fileURLToPath(new URL('./support/cfr-002d-test-turn-worker.mjs', import.meta.url));

async function startWorker(database) {
  const child = fork(workerFile, [database], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  try {
    const [ready] = await once(child, 'message', { signal: AbortSignal.timeout(15_000) });
    assert.equal(ready.ready, true);
  } catch (error) {
    child.kill('SIGKILL');
    throw error;
  }
  return {
    pid: child.pid,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const stopped = once(child, 'exit', { signal: AbortSignal.timeout(8_000) });
      child.kill('SIGKILL');
      return stopped;
    },
    async call(identity, args) {
      const requestId = randomUUID();
      const pending = new Promise((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timeout);
          child.off('message', onMessage);
          child.off('exit', onExit);
        };
        const timeout = setTimeout(() => { cleanup(); reject(new Error('Worker request expired')); }, 8000);
        function onMessage(reply) {
          if (reply.requestId !== requestId) return;
          cleanup();
          if (reply.error) reject(Object.assign(new Error(reply.error), { code: reply.code }));
          else resolve(reply.result);
        }
        function onExit() { cleanup(); reject(new Error('Worker stopped while handling a request')); }
        child.on('message', onMessage);
        child.once('exit', onExit);
      });
      child.send({ requestId, identity, args });
      return pending;
    },
  };
}

test('a synthetic Test turn survives a real worker kill with one canonical input and reply', { timeout: 40_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'cfr-hosted-turn-'));
  const database = join(directory, 'postgres');
  let db;
  let worker;
  t.after(async () => {
    await worker?.stop();
    await db?.close();
    await rm(directory, { recursive: true, force: true });
  });
  db = await PGlite.create(database, databaseOptions);
  for (const name of [
    '01_extensions.sql', '02_schema_core.sql', '03_schema_graph_rag.sql', '04_schema_agents_tasks.sql',
    '05_schema_decision_conflict.sql', '06_schema_manual_marketing_ticketing_glossary.sql',
    '07_schema_security_compliance_auth.sql', '08_indexes_constraints.sql', '14_conversational_continuity.sql',
  ]) await db.exec(await readFile(new URL('../../db/sql/v2/' + name, import.meta.url), 'utf8'));
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth; CREATE TABLE comind.cm_agent_operations_operator (user_id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;`);
  await db.exec(await readFile(new URL('../../db/operations/cfr_002d_test_turn_install.sql', import.meta.url), 'utf8'));
  const names = { owner: randomUUID(), other: randomUUID(), actor: randomUUID(), project: randomUUID(),
    conversation: randomUUID(), readOnly: randomUUID(), generation: randomUUID() };
  await db.query('INSERT INTO comind.cm_agent_operations_operator(user_id) VALUES ($1),($2)', [names.owner, names.other]);
  await db.query("INSERT INTO comind.cm_project (project_id,title,slug) VALUES ($1,'CFR Test','cfr-002d-hosted-test')", [names.project]);
  await db.query("INSERT INTO comind.cm_actor (actor_id,kind,meta) VALUES ($1,'person',jsonb_build_object('cfr_test_auth_user_id',$2::text))",
    [names.actor, names.owner]);
  await db.query(`INSERT INTO comind.cm_conversation (conv_id,project_id,owner_actor_id,source,metadata) VALUES
    ($1,$3,$4,'cfr_002d_hosted_test','{"cfr_test_write":"enabled"}'),
    ($2,$3,$4,'cfr_002d_hosted_test','{}')`, [names.conversation, names.readOnly, names.project, names.actor]);
  const { rows: [grants] } = await db.query(`SELECT
    has_function_privilege('authenticated','public.operator_cfr_test_turn(uuid,text,uuid,text,integer)','EXECUTE') AS auth,
    has_function_privilege('anon','public.operator_cfr_test_turn(uuid,text,uuid,text,integer)','EXECUTE') AS anon`);
  assert.deepEqual(grants, { auth: true, anon: false });
  await db.close();
  db = undefined;

  worker = await startWorker(database);
  const firstPid = worker.pid;
  const input = 'Persist this synthetic input before the worker begins.';
  const args = (action, id = names.generation, text = null, after = null) => [names.conversation, action, id, text, after];
  assert.equal(await worker.call(names.other, args('start', names.generation, input)), null);
  assert.equal(await worker.call(names.owner, [names.readOnly, 'start', names.generation, input, null]), null);
  const sameStart = args('start', names.generation, input);
  const starts = await Promise.all([worker.call(names.owner, sameStart), worker.call(names.owner, sameStart)]);
  assert.deepEqual(starts[0], starts[1]);
  assert.equal(starts[0].lastLocalSequence, 0);
  await assert.rejects(worker.call(names.owner, args('start', names.generation, 'Different input')), error => error.code === '23505');
  const advance = after => args('advance', names.generation, null, after);
  const two = await Promise.all([worker.call(names.owner, advance(0)), worker.call(names.owner, advance(0))]);
  assert.deepEqual(two[0], two[1]);
  assert.equal(two[0].lastLocalSequence, 1);
  const paused = await worker.call(names.owner, advance(1));
  assert.equal(paused.lastLocalSequence, 2);
  assert.deepEqual(await worker.stop(), [null, 'SIGKILL']);

  worker = await startWorker(database);
  assert.notEqual(worker.pid, firstPid);
  assert.deepEqual(await worker.call(names.owner, args('read', null)), paused);
  assert.equal(await worker.call(names.other, advance(2)), null);
  assert.equal(await worker.call(names.other, args('read', null)), null);
  const third = await Promise.all([worker.call(names.owner, advance(2)), worker.call(names.owner, advance(2))]);
  assert.deepEqual(third[0], third[1]);
  assert.equal(third[0].lastLocalSequence, 3);
  const completion = await Promise.all([worker.call(names.owner, advance(3)), worker.call(names.owner, advance(3))]);
  assert.deepEqual(completion[0], completion[1]);
  assert.equal(completion[0].generationId, names.generation);
  assert.equal(completion[0].status, 'completed');
  assert.equal(completion[0].lastLocalSequence, 4);
  const secondPid = worker.pid;
  await worker.stop();
  worker = undefined;

  db = await PGlite.create(database, databaseOptions);
  const { rows: messages } = await db.query(
    "SELECT role,content FROM comind.cm_message WHERE conv_id=$1 ORDER BY created_at,role DESC", [names.conversation]);
  assert.deepEqual(messages, [{ role: 'user', content: input }, { role: 'assistant', content: completion[0].text }]);
  const { rows: capture } = await db.query(
    'SELECT sequence_no::int, event_type, event_sha256 FROM comind.cm_conversation_capture_event WHERE conv_id=$1 ORDER BY sequence_no',
    [names.conversation]);
  assert.deepEqual(capture.map(row => row.sequence_no), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(capture.map(row => row.event_type), ['user_message_observed', 'assistant_generation_started',
    'assistant_delta', 'assistant_delta', 'assistant_delta', 'assistant_generation_completed']);
  assert.equal(new Set(capture.map(row => row.event_sha256)).size, 6);
  t.diagnostic(`First worker ${firstPid} killed after two saved response events. Fresh worker ${secondPid} resumed the same generation. Independent database readback found one user row, one assistant row and six immutable capture events.`);
});
