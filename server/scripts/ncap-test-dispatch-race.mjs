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
async function waitForDispatchLocks(observer, applicationNames) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await observer.query('SELECT pg_stat_clear_snapshot()');
    const { rows: [row] } = await observer.query(`SELECT count(*)::integer AS waiting FROM pg_stat_activity
      WHERE application_name = ANY($1::text[]) AND wait_event_type='Lock'`, [applicationNames]);
    if (row.waiting === applicationNames.length) return;
    await delay(25);
  }
  assert.fail('dispatch callers did not reach the expected lock barrier');
}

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
  await waitForDispatchLocks(blocker, ['ncap-dispatch-race-1', 'ncap-dispatch-race-2']);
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

  const { rows: [approvalClaim] } = await blocker.query(`SELECT c.execution_id,c.epoch,
      actor.actor_id, actor.org_id
    FROM public.ncap_ci_fixture f
    JOIN comind.cm_ncap_test_claim c USING (proposal_id)
    JOIN comind.cm_ncap_test_control scope USING (proposal_id)
    JOIN comind.cm_foundry_authorization_decision decision USING (authorization_decision_id)
    JOIN comind.cm_actor actor ON actor.actor_id = decision.decided_by_actor_id
    WHERE f.name='member-change-race' AND c.state='admitted'`);
  assert.ok(approvalClaim, 'exact membership race fixture required');
  const owner = [approvalClaim.org_id, approvalClaim.actor_id];
  await blocker.query('BEGIN');
  locked = true;
  const downgraded = await blocker.query(
    "UPDATE comind.cm_org_member SET role='member' WHERE org_id=$1 AND actor_id=$2 AND role='owner'", owner);
  assert.equal(downgraded.rowCount, 1);
  attempts = [first.query('SELECT comind.cm_ncap_claim_test_dispatch($1,$2) AS admitted',
    [approvalClaim.execution_id, approvalClaim.epoch])];
  const approvalOutcome = Promise.allSettled(attempts);
  await waitForDispatchLocks(blocker, ['ncap-dispatch-race-1']);
  await blocker.query('COMMIT');
  locked = false;
  const [approvalResult] = await approvalOutcome;
  if (approvalResult.status === 'rejected') throw approvalResult.reason;
  assert.equal(approvalResult.value.rows[0].admitted, false, 'committed owner change must deny waiting caller');
  const { rows: [held] } = await blocker.query(`SELECT c.state,c.dispatched_at,r.status
    FROM comind.cm_ncap_test_claim c JOIN public.comind_cost_reservations r ON r.id=c.reservation_id
    WHERE c.execution_id=$1`, [approvalClaim.execution_id]);
  assert.deepEqual(held, { state: 'admitted', dispatched_at: null, status: 'reserved' });
  await blocker.query("UPDATE comind.cm_org_member SET role='owner' WHERE org_id=$1 AND actor_id=$2", owner);
  console.log('NCAP isolated membership race: committed owner change denied dispatch and retained the reservation');
} finally {
  if (locked) await clients[0].query('ROLLBACK').catch(() => undefined);
  await Promise.allSettled(attempts);
  await Promise.allSettled(clients.map(client => client.end()));
}
