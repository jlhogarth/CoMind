import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import {
  DELIVERY_SESSION, acknowledgeDelivery, prepareDelivery, readDelivery,
} from '../src/research-department/delivery-ack.mjs';

// This test mirrors the fixed owner binding in a fresh, disposable CI database.
const project = 'ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const doi = '10.25968/opus-864';
const refId = '3c92ef54-7840-4a10-ab98-9ebb5ea38a54';
const linkId = 'da34c8c3-2cf1-465b-82eb-8a62b8393ad8';
const sourceDigest = '3a633ac2c9eec99048d13d5132c1b8026abf6264e5b2c51e19220b785baa22ba';
const database = 'rdep_delivery_timeout_test';
const waitMs = 600;

function identity() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.GITHUB_REPOSITORY, 'jlhogarth/CoMind');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'pull_request');
  assert.equal(event.pull_request.number, 593);
  assert.equal(event.pull_request.head.repo.full_name, 'jlhogarth/CoMind');
  assert.equal(event.pull_request.head.ref, 'issue-592-rdep-001-research-first-build');
  const consumerHead = event.pull_request.head.sha;
  const consumerRunId = process.env.GITHUB_RUN_ID;
  assert.match(consumerHead, /^[a-f0-9]{40}$/);
  assert.match(consumerRunId, /^\d{1,24}$/);
  return { consumerHead, consumerRunId };
}

const hosted = identity();
const pool = new Pool({
  host: '127.0.0.1', port: 5432, user: 'postgres', password: 'postgres', database,
  max: 1, connectionTimeoutMillis: 3000, statement_timeout: 3000, ssl: false,
});

function scopedContext(readOnly = false) {
  return {
    queryFn: async (sql, params) => {
      const client = await pool.connect();
      try {
        await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
        await client.query('SET LOCAL ROLE rdep_delivery_fixture_operator');
        const result = await client.query(sql, params);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

async function seed() {
  const guard = await pool.query('SELECT current_database() AS name, current_setting(\'server_version_num\') AS version');
  assert.equal(guard.rows[0].name, database);
  assert.match(guard.rows[0].version, /^17\d{4}$/);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE SCHEMA comind;
      CREATE SCHEMA comind_pm;
      CREATE ROLE rdep_delivery_fixture_operator NOLOGIN;
      CREATE TABLE comind_pm.pm_research_sessions (
        id uuid PRIMARY KEY, project_id uuid NOT NULL, session_key text NOT NULL,
        actor text NOT NULL, status text NOT NULL, projection_status text NOT NULL, notes jsonb NOT NULL
      );
      CREATE TABLE comind.cm_research_refs (
        ref_id uuid PRIMARY KEY, research_session_id uuid REFERENCES comind_pm.pm_research_sessions,
        document_identifier text NOT NULL, authority_level text NOT NULL, lifecycle_status text NOT NULL,
        metadata jsonb NOT NULL
      );
      CREATE TABLE comind_pm.pm_links (
        id uuid PRIMARY KEY, project_id uuid NOT NULL, external_id text NOT NULL, metadata jsonb NOT NULL
      );
      CREATE TABLE comind_pm.rdep_delivery_transitions (
        ordinal bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        state text NOT NULL, intent_digest text NOT NULL
      );
      CREATE FUNCTION comind_pm.record_delivery_transition() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
        BEGIN
          IF OLD.notes->'rdepDelivery' IS DISTINCT FROM NEW.notes->'rdepDelivery' THEN
            INSERT INTO comind_pm.rdep_delivery_transitions (state, intent_digest)
            VALUES (NEW.notes->'rdepDelivery'->>'state', NEW.notes->'rdepDelivery'->>'intentDigest');
          END IF;
          RETURN NEW;
        END;
      $$;
      CREATE TRIGGER rdep_delivery_transition AFTER UPDATE OF notes ON comind_pm.pm_research_sessions
        FOR EACH ROW EXECUTE FUNCTION comind_pm.record_delivery_transition();
      GRANT USAGE ON SCHEMA comind, comind_pm TO rdep_delivery_fixture_operator;
      GRANT SELECT ON comind_pm.pm_research_sessions, comind.cm_research_refs,
        comind_pm.pm_links, comind_pm.rdep_delivery_transitions TO rdep_delivery_fixture_operator;
      GRANT UPDATE (notes) ON comind_pm.pm_research_sessions TO rdep_delivery_fixture_operator;
    `);
    const id = randomUUID();
    const metadata = { source_digest: sourceDigest, automatic_ingestion_allowed: false };
    await client.query(`INSERT INTO comind_pm.pm_research_sessions VALUES
      ($1,$2,$3,'RDEP-001','complete','synced',$4)`,
      [id, project, DELIVERY_SESSION, JSON.stringify({ rdepDataCiteReceipt: { digest: sourceDigest } })]);
    await client.query(`INSERT INTO comind.cm_research_refs VALUES ($1,$2,$3,'unverified','candidate',$4)`,
      [refId, id, doi, JSON.stringify(metadata)]);
    await client.query('INSERT INTO comind_pm.pm_links VALUES ($1,$2,$3,$4)',
      [linkId, project, doi, JSON.stringify({ ...metadata, source_ref_id: refId })]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

const write = scopedContext();
const read = scopedContext(true);
const acknowledge = d => ({ ...hosted, intentDigest: d.intentDigest, refId, linkId, sourceDigest });

async function transitions() {
  const r = await read.queryFn(`SELECT state, intent_digest
    FROM comind_pm.rdep_delivery_transitions ORDER BY ordinal`);
  return r.rows;
}

function emit(event, extra) {
  writeSync(1, JSON.stringify({ event, ...hosted, pid: process.pid, ...extra }) + '\n');
}

async function run(stage) {
  if (stage === 'prepare') {
    await seed();
    const { delivery, replayed } = await prepareDelivery(write);
    assert.equal(replayed, false);
    assert.equal(delivery.state, 'PREPARED');
    assert.deepEqual(await transitions(), [{ state: 'PREPARED', intent_digest: delivery.intentDigest }]);
    emit('RDEP_PREPARED', { intentDigest: delivery.intentDigest });
    return;
  }

  const { delivery } = await readDelivery(read);
  const ack = acknowledge(delivery);
  const prepared = { state: 'PREPARED', intent_digest: delivery.intentDigest };
  const accepted = { ...prepared, state: 'ACKNOWLEDGED' };
  if (stage === 'withhold') {
    assert.equal(delivery.state, 'PREPARED');
    assert.equal(delivery.ack, undefined);
    for (const wrong of [{ linkId: randomUUID() }, { intentDigest: '0'.repeat(64) }]) {
      await assert.rejects(acknowledgeDelivery({ ...write, ack: { ...ack, ...wrong } }),
        { code: 'DELIVERY_ACK_INVALID' });
    }
    assert.deepEqual(await transitions(), [prepared]);
    const start = performance.now();
    let samples = 0;
    do {
      const current = await readDelivery(read);
      assert.deepEqual(current.delivery, delivery);
      samples += 1;
      await delay(50);
    } while (performance.now() - start < waitMs);
    assert.deepEqual((await readDelivery(read)).delivery, delivery);
    assert.deepEqual(await transitions(), [prepared]);
    emit('RDEP_ACK_WAIT_TIMEOUT', {
      intentDigest: delivery.intentDigest, elapsedMs: Math.floor(performance.now() - start),
      samples, rejected: 2, state: delivery.state,
    });
    process.kill(process.pid, 'SIGKILL');
    return;
  }

  if (stage === 'recover') {
    assert.equal(delivery.state, 'PREPARED');
    assert.deepEqual(await transitions(), [prepared]);
    const first = await acknowledgeDelivery({ ...write, ack });
    assert.equal(first.replayed, false);
    assert.equal(first.delivery.state, 'ACKNOWLEDGED');
    emit('RDEP_REPLACEMENT_ACK', { intentDigest: delivery.intentDigest });
    return;
  }

  if (stage === 'verify') {
    assert.equal(delivery.state, 'ACKNOWLEDGED');
    assert.deepEqual(delivery.ack, ack);
    // Running a replay with a read-only transaction also proves there was no replay write.
    const replay = await acknowledgeDelivery({ ...read, ack });
    assert.equal(replay.replayed, true);
    assert.deepEqual(replay.delivery, delivery);
    assert.deepEqual(await transitions(), [prepared, accepted]);
    const cardinality = await read.queryFn(`SELECT count(*)::int AS edges FROM comind_pm.pm_links
      WHERE project_id=$1 AND external_id=$2 AND metadata->>'source_ref_id'=$3`, [project, doi, refId]);
    assert.equal(cardinality.rows[0].edges, 1);
    emit('RDEP_ISOLATED_ACK_RECONCILED', {
      intentDigest: delivery.intentDigest, sourceDigest, acceptedAckTransitions: 1,
      pmDeliveryEdges: 1, replayed: true, providerRequests: 0,
    });
    return;
  }

  throw new Error('Invalid delivery proof stage');
}

try {
  await run(process.argv[2]);
} finally {
  await pool.end();
}
