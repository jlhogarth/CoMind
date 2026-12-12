import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const PROJECT = 'proj_tfOEmAph5NxtoQSFYytn2QBa';
const AGENT = 'agent_6b150198499c8191898a85340796a8fe';
const SOURCE = 'comind_manager_source.aed_coverage';
const MAX_ACTIONS_PER_POLL = 4;
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const API_DEADLINE_MS = 8_000;
const MAX_SESSION_SPEND_CENTS = 25;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const opaqueId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(value);
const id = (value, prefix) => opaqueId(value) && value.startsWith(prefix);

export const monitorGapFunction = {
  name: 'record_monitor_gap',
  description: 'Record one verified AED coverage observation in CoMind Test. The application verifies the current source and selects the finding. This tool gives no authority to change work, send notifications, or approve actions.',
  strict: true,
  parameters: {
    type: 'object',
    properties: { source: { type: 'string', enum: ['aed_test'] } },
    required: ['source'],
    additionalProperties: false,
  },
};

export async function readCoverage(reader) {
  const { rows: [row] } = await reader.query('SELECT * FROM comind_manager_source.aed_coverage()');
  if (!row) throw new Error('CoMind AED projection returned no coverage observation.');
  const observedAt = new Date(row.observed_at).toISOString();
  const latestEventAt = row.latest_event_at && new Date(row.latest_event_at).toISOString();
  const evidenceState = !latestEventAt ? 'no_events_observed'
    : Date.parse(observedAt) - Date.parse(latestEventAt) > STALE_AFTER_MS
      ? 'event_evidence_aging' : 'live_execution_unverified';
  return {
    source: SOURCE, environment: 'Test', observation: 'persisted_execution_evidence',
    observed_at: observedAt, execution_count: Number(row.execution_count),
    event_count: Number(row.event_count), latest_source_event_at: latestEventAt,
    latest_ingest_at: row.latest_ingest_at && new Date(row.latest_ingest_at).toISOString(),
    evidence_state: evidenceState, active_runner: 'unverified',
  };
}

function exactArguments(actual, names) {
  return actual !== null && typeof actual === 'object' && !Array.isArray(actual)
    && Object.keys(actual).length === names.length && names.every(key => Object.hasOwn(actual, key));
}

export function prepareOutcome(name, args, evidence, providerObservation) {
  if (name === 'get_monitor_coverage') {
    if (!exactArguments(args, ['surface', 'detail']) || !['summary', 'evidence'].includes(args.detail)) {
      return { success: false, error: 'Invalid coverage arguments.' };
    }
    if (!['all', 'openai_platform', 'comind_runner'].includes(args.surface)) {
      return { success: false, error: 'This source is not bound to the CoMind Test coverage reader.' };
    }
    return { success: true, output: JSON.stringify({
      ...(args.surface !== 'openai_platform' ? { comind_test_coverage: evidence } : {}),
      ...(args.surface !== 'comind_runner' ? { openai_platform: providerObservation } : {}),
      limitations: ['Only enrolled Agents API sessions are observable here.',
        'Persisted AED events do not prove current runner liveness or consumer ChatGPT visibility.'],
    }) };
  }
  if (name === monitorGapFunction.name) {
    if (!exactArguments(args, ['source']) || args.source !== 'aed_test') {
      return { success: false, error: 'Only the AED Test source can be recorded.' };
    }
    const gap = { source: args.source, observed_at: evidence.observed_at, finding: evidence.evidence_state };
    return { success: true, output: JSON.stringify({ recorded: true, ...gap }), gap };
  }
  return { success: false, error: 'This tool has no verified application handler on this Test runner.' };
}

export function agentsClient({ apiKey, fetcher = fetch, signal }) {
  async function request(sessionId, suffix = '', options = {}) {
    const { headers, ...requestOptions } = options;
    const response = await fetcher('https://api.openai.com/v1/agents/sessions/' + encodeURIComponent(sessionId) + suffix, {
      ...requestOptions, redirect: 'error',
      headers: { Authorization: 'Bearer ' + apiKey, 'OpenAI-Beta': 'agents=v1',
        'OpenAI-Project': PROJECT, 'Content-Type': 'application/json', ...headers },
      signal: AbortSignal.any([AbortSignal.timeout(API_DEADLINE_MS), ...(signal ? [signal] : [])]),
    });
    if (!response.ok) throw new Error('Agents API HTTP ' + response.status);
    return response;
  }
  return {
    async retrieve(sessionId) { return (await request(sessionId)).json(); },
    async submit(sessionId, turnId, callId, outcome) {
      const key = 'comind-manager-' + hash([sessionId, turnId, callId]);
      await request(sessionId, '/events', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({
        events: [{
          type: 'agent.session.input.tool_result', turn_id: turnId, call_id: callId, ...outcome,
        }],
      }) });
    },
  };
}

function functionActions(session) {
  if (!Array.isArray(session.required_actions)) throw new Error('Invalid provider action inventory.');
  // The API owns the identifier format. Hosted function calls can use an exec_ identifier.
  return session.required_actions.filter(action => action.type === 'function_call'
    && opaqueId(action.turn_id) && opaqueId(action.call_id) && typeof action.name === 'string');
}

function funded(session) {
  const spend = session.spend_control;
  return session.status === 'requires_action' && Number.isFinite(spend?.limit)
    && spend.limit > 0 && spend.limit <= MAX_SESSION_SPEND_CENTS
    && Number.isFinite(spend.consumed) && spend.consumed >= 0 && spend.consumed < spend.limit;
}

function fingerprint(action) {
  const args = action.arguments;
  const sorted = args && typeof args === 'object' && !Array.isArray(args)
    ? Object.entries(args).sort(([a], [b]) => a.localeCompare(b)) : args;
  return hash([action.name, sorted]);
}

export async function serveSession({ client, store, sessionId, loadEvidence, canRun }) {
  if (!canRun() || !id(sessionId, 'sess_') || !await store.active(sessionId)) return;
  const session = await client.retrieve(sessionId);
  if (session.id !== sessionId || session.agent?.id !== AGENT) throw new Error('Session agent identity did not match enrollment.');
  const pending = functionActions(session);
  // An action absent after a restart might have been cancelled or handled elsewhere.
  // The local receipt must retain that uncertainty unless a successful POST was seen.
  await store.reconcile(sessionId, pending);
  if (!funded(session)) return;
  for (const action of pending.slice(0, MAX_ACTIONS_PER_POLL)) {
    if (!canRun() || !await store.active(sessionId)) return;
    const digest = fingerprint(action);
    const { turn_id: turnId, call_id: callId } = action;
    let receipt = await store.receipt(sessionId, turnId, callId);
    if (!receipt) {
      const evidence = await loadEvidence();
      const prepared = prepareOutcome(action.name, action.arguments, evidence, {
        scope: 'enrolled_session', status: session.status,
        observed_at: new Date().toISOString(),
      });
      if (!canRun()) return;
      receipt = await store.persist(sessionId, turnId, callId, action.name, digest, prepared);
    }
    if (!receipt || receipt.request_digest !== digest || receipt.delivery_state !== 'pending') continue;
    if (!canRun() || !await store.active(sessionId)) return;
    const current = await client.retrieve(sessionId);
    const stillPending = current.id === sessionId && current.agent?.id === AGENT && funded(current)
      && functionActions(current).some(item => item.turn_id === turnId && item.call_id === callId
        && fingerprint(item) === digest);
    if (!stillPending || !canRun() || !await store.active(sessionId)) continue;
    if (!await store.reserveSubmission(sessionId, turnId, callId) || !canRun()) continue;
    await client.submit(sessionId, turnId, callId, receipt.result);
    await store.mark(sessionId, turnId, callId, 'submitted');
    // The provider may now be generating. The next poll reads the new state.
    return;
  }
}

export function postgresStore(connection) {
  return {
    async active(sessionId) {
      return (await connection.query(
        'SELECT 1 FROM comind_manager_test.enrollment WHERE session_id = $1 AND agent_id = $2',
        [sessionId, AGENT],
      )).rowCount === 1;
    },
    async receipt(sessionId, turnId, callId) {
      return (await connection.query(
        `SELECT request_digest, result, delivery_state FROM comind_manager_test.function_receipt
         WHERE (session_id, turn_id, call_id) = ($1, $2, $3)`, [sessionId, turnId, callId],
      )).rows[0];
    },
    async persist(sessionId, turnId, callId, name, digest, prepared) {
      const { gap, ...result } = prepared;
      await connection.query('BEGIN');
      try {
        const inserted = await connection.query(
          `INSERT INTO comind_manager_test.function_receipt (session_id, turn_id, call_id, tool_name, request_digest, result)
           SELECT e.session_id, $2, $3, $4, $5, $6::jsonb
           FROM comind_manager_test.enrollment e
           WHERE e.session_id = $1 AND e.agent_id = $7 AND
             (SELECT count(*) FROM comind_manager_test.function_receipt r WHERE r.session_id = e.session_id) < e.max_results
           ON CONFLICT DO NOTHING RETURNING request_digest, result, delivery_state`,
          [sessionId, turnId, callId, name, digest, JSON.stringify(result), AGENT],
        );
        if (inserted.rowCount && gap) await connection.query(
          `INSERT INTO comind_manager_test.monitor_gap (session_id, turn_id, call_id, source, observed_at, finding)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [sessionId, turnId, callId, gap.source, gap.observed_at, gap.finding],
        );
        await connection.query('COMMIT');
        return inserted.rows[0];
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      }
    },
    async reserveSubmission(sessionId, turnId, callId) {
      return (await connection.query(
        `UPDATE comind_manager_test.function_receipt SET submission_attempts = submission_attempts + 1
         WHERE (session_id, turn_id, call_id) = ($1, $2, $3) AND delivery_state = 'pending'
           AND submission_attempts < 2`, [sessionId, turnId, callId],
      )).rowCount === 1;
    },
    async mark(sessionId, turnId, callId, state) {
      await connection.query(
        `UPDATE comind_manager_test.function_receipt SET delivery_state = $4
         WHERE (session_id, turn_id, call_id) = ($1, $2, $3) AND delivery_state = 'pending'`,
        [sessionId, turnId, callId, state],
      );
    },
    async reconcile(sessionId, pending) {
      const { rows } = await connection.query(
        `SELECT turn_id, call_id FROM comind_manager_test.function_receipt
         WHERE session_id = $1 AND delivery_state = 'pending'`, [sessionId],
      );
      for (const receipt of rows) {
        if (!pending.some(a => a.turn_id === receipt.turn_id && a.call_id === receipt.call_id)) {
          await this.mark(sessionId, receipt.turn_id, receipt.call_id, 'cleared_without_receipt');
        }
      }
    },
  };
}

function testDatabase(value, project, role, ca) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Invalid scoped Test database configuration for ' + role); }
  if (url.protocol !== 'postgresql:' || url.hostname !== 'db.' + project + '.supabase.co'
    || (url.port && url.port !== '5432') || url.pathname !== '/postgres' || url.search || url.hash
    || url.username !== role || !url.password || !ca?.includes('BEGIN CERTIFICATE')) {
    throw new Error('Invalid scoped Test database configuration for ' + role);
  }
  return { connectionString: value, ssl: { ca, rejectUnauthorized: true }, max: 1,
    connectionTimeoutMillis: 5_000, query_timeout: 6_000, statement_timeout: 5_000,
    idle_in_transaction_session_timeout: 6_000 };
}

async function run(env) {
  const cutoff = Date.parse(env.COMIND_MANAGER_STOP_AT);
  if (env.COMIND_MANAGER_TEST_ONLY !== 'true' || !env.COMIND_MANAGER_OPENAI_API_KEY
    || !Number.isFinite(cutoff) || cutoff <= Date.now() || cutoff - Date.now() > 86_400_000) {
    throw new Error('A scoped Test API key and a future Test cutoff within 24 hours are required.');
  }
  const sourceConfig = testDatabase(env.COMIND_MANAGER_SOURCE_DATABASE_URL,
    'sbgfuanxiqepcoboxzcl', 'comind_conversation_manager_reader', env.COMIND_MANAGER_SOURCE_CA);
  const storeConfig = testDatabase(env.COMIND_MANAGER_STORE_DATABASE_URL,
    'xqpbvkoidkpdgjwzlpxh', 'comind_conversation_manager_worker', env.COMIND_MANAGER_STORE_CA);
  const { Pool } = await import('pg');
  const reader = new Pool(sourceConfig);
  const writer = new Pool(storeConfig);
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop.abort());
  for (const pool of [reader, writer]) pool.on('error', error => {
    console.error(JSON.stringify({ event: 'conversation_manager_pool_error', code: error.code ?? 'pool_error' }));
  });
  const client = agentsClient({ apiKey: env.COMIND_MANAGER_OPENAI_API_KEY, signal: stop.signal });
  const canRun = () => !stop.signal.aborted && Date.now() < cutoff;
  const cutoffTimer = setTimeout(() => stop.abort(), cutoff - Date.now());
  try {
    const [sourceIdentity, storeIdentity] = await Promise.all([
      reader.query('SELECT current_user AS role'),
      writer.query('SELECT current_user AS role'),
    ]);
    if (sourceIdentity.rows[0]?.role !== 'comind_conversation_manager_reader'
      || storeIdentity.rows[0]?.role !== 'comind_conversation_manager_worker') {
      throw new Error('Test database identity did not match the authorized roles.');
    }
    while (canRun()) {
      try {
        const evidence = await readCoverage(reader);
        if (!canRun()) break;
        await writer.query(
          `INSERT INTO comind_manager_test.coverage_snapshot (source, observed_at, evidence)
           VALUES ('aed_test', $1, $2::jsonb)
           ON CONFLICT (source) DO UPDATE SET observed_at = EXCLUDED.observed_at, evidence = EXCLUDED.evidence
           WHERE coverage_snapshot.observed_at < EXCLUDED.observed_at`,
          [evidence.observed_at, JSON.stringify(evidence)],
        );
        const enrolled = await writer.query(
          'SELECT session_id FROM comind_manager_test.enrollment WHERE agent_id = $1 ORDER BY expires_at, session_id LIMIT 4',
          [AGENT],
        );
        for (const { session_id: sessionId } of enrolled.rows) {
          if (!canRun()) break;
          const connection = await writer.connect();
          try {
            const { rows: [lock] } = await connection.query(
              'SELECT pg_try_advisory_lock(hashtextextended($1, 630)) AS acquired', [sessionId]);
            if (lock.acquired) try {
              await serveSession({ client, store: postgresStore(connection), sessionId, canRun,
                loadEvidence: () => readCoverage(reader) });
            } finally {
              await connection.query('SELECT pg_advisory_unlock(hashtextextended($1, 630))', [sessionId]);
            }
          } catch (error) {
            connection.release(true); // Closing the DB session releases any uncertain lock.
            const code = error.code ?? 'session_reconcile_needed';
            console.error(JSON.stringify({ event: 'conversation_manager_session_error', code }));
            continue;
          }
          connection.release();
        }
        console.log(JSON.stringify({ event: 'conversation_manager_poll', observed_at: evidence.observed_at,
          evidence_state: evidence.evidence_state, enrolled_sessions: enrolled.rowCount }));
      } catch (error) {
        console.error(JSON.stringify({ event: 'conversation_manager_poll_error', code: error.code ?? 'unavailable' }));
      }
      if (canRun()) await delay(30_000, undefined, { signal: stop.signal }).catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
    }
  } finally {
    clearTimeout(cutoffTimer);
    await Promise.all([reader.end(), writer.end()]);
    console.log(JSON.stringify({ event: 'conversation_manager_stopped', stopped_at: new Date().toISOString() }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.env).catch(error => {
    console.error(JSON.stringify({ event: 'conversation_manager_startup_rejected',
      code: error.code ?? 'configuration_or_runtime_error' }));
    process.exitCode = 1;
  });
}
