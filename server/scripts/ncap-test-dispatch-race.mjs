// Isolated PostgreSQL fixture only. Force both callers to wait on the scope
// lock before releasing it, reproducing the former stale-claim race.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL ?? '');
assert.ok(['postgres:', 'postgresql:'].includes(url.protocol));
assert.ok(['localhost', '127.0.0.1', '[::1]', 'db'].includes(url.hostname));
assert.equal(url.pathname, '/comind_ci');
assert.ok(!url.searchParams.has('host') && !url.searchParams.has('dbname'));
const clients = Array.from({ length: 3 }, (_, index) => new pg.Client({
  connectionString: url.toString(), application_name: `ncap-dispatch-race-${index}`,
  connectionTimeoutMillis: 5000, statement_timeout: 10000,
}));
let locked = false;
let attempts = [];
try {
  await Promise.all(clients.map(client => client.connect()));
  const [blocker, first, second] = clients;
  const { rows: [claim] } = await blocker.query(`SELECT c.execution_id,c.proposal_id,c.epoch
    FROM comind.cm_ncap_test_claim c JOIN public.ncap_ci_fixture f USING(proposal_id)
    WHERE f.name='race' AND c.state='admitted'`);
  assert.ok(claim, 'exact admitted fixture required');
  const { rows: [missingEpoch] } = await blocker.query(
    'SELECT comind.cm_ncap_claim_test_dispatch($1,NULL) AS admitted', [claim.execution_id]);
  assert.equal(missingEpoch.admitted, false, 'missing epoch must deny without changing the claim');
  await blocker.query('BEGIN');
  locked = true;
  await blocker.query('SELECT proposal_id FROM comind.cm_ncap_test_control WHERE proposal_id=$1 FOR UPDATE', [claim.proposal_id]);
  attempts = [first, second].map(client => client.query(
    'SELECT comind.cm_ncap_claim_test_dispatch($1,$2) AS admitted', [claim.execution_id, claim.epoch]));
  // Attach rejection handlers immediately while awaiting the lock barrier.
  const outcomes = Promise.allSettled(attempts);
  const deadline = Date.now() + 5000;
  let waiting = 0;
  while (waiting < 2 && Date.now() < deadline) {
    await blocker.query('SELECT pg_stat_clear_snapshot()');
    const { rows: [row] } = await blocker.query(`SELECT count(*)::integer AS waiting FROM pg_stat_activity
      WHERE application_name IN ('ncap-dispatch-race-1','ncap-dispatch-race-2') AND wait_event_type='Lock'`);
    waiting = row.waiting;
    if (waiting < 2) await delay(25);
  }
  assert.equal(waiting, 2, 'both dispatch callers must be waiting before release');
  await blocker.query('COMMIT');
  locked = false;
  const results = await outcomes;
  assert.ok(results.every(result => result.status === 'fulfilled'), 'dispatch queries must complete');
  const decisions = results.map(result => result.value.rows[0].admitted).sort();
  assert.deepEqual(decisions, [false, true], 'exactly one concurrent dispatch admitted');
  const { rows: [readback] } = await blocker.query(
    'SELECT state,dispatched_at IS NOT NULL AS sent FROM comind.cm_ncap_test_claim WHERE execution_id=$1', [claim.execution_id]);
  assert.equal(readback.state, 'dispatching');
  assert.equal(readback.sent, true);
  console.log('NCAP isolated concurrent dispatch: one admitted, one denied, durable dispatch read back');
} finally {
  if (locked) await clients[0].query('ROLLBACK').catch(() => undefined);
  await Promise.allSettled(attempts);
  await Promise.allSettled(clients.map(client => client.end()));
}
