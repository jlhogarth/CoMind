import assert from 'node:assert/strict';
import { writeSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { openRdepHostedTestContext } from './rdep-hosted-context.mjs';
import { prepareDelivery, readDelivery, acknowledgeDelivery } from '../src/research-department/delivery-ack.mjs';

const operation = 'managed_retry';
const stage = process.argv[2];
assert.ok(['withhold','recover','verify'].includes(stage));
const { pool, scopedQuery, event } = openRdepHostedTestContext({readOnly:stage==='verify'});
const context = {queryFn:scopedQuery,operation};
const run = {
  consumerRunId:process.env.GITHUB_RUN_ID,
  consumerHead:event.pull_request.head.sha,
};
const project = 'ff0189b5-6733-4ef9-b6ed-e9729c3cd54f';
const waitMs = 600;
const proofKey = 'rdepRetryWait';

function emit(receipt, payload) {
  writeSync(1, JSON.stringify({receipt,pid:process.pid,...run,...payload,providerRequests:0})+'\n');
}

function verifyWait({row,delivery}) {
  const saved = row.notes[proofKey];
  assert.ok(saved);
  assert.equal(saved.intentDigest,delivery.intentDigest);
  assert.equal(saved.sourceDigest,delivery.sourceDigest);
  assert.equal(saved.rejected,2);
  assert.ok(Number.isSafeInteger(saved.elapsedMs)&&saved.elapsedMs>=waitMs);
  assert.match(saved.consumerRunId,/^\d{1,24}$/);
  assert.match(saved.consumerHead,/^[a-f0-9]{40}$/);
  return saved;
}

async function withhold() {
  const prepared = await prepareDelivery(context);
  const {row,delivery} = prepared;
  if (row.notes[proofKey]) {
    emit('RDEP_MANAGED_WAIT_REPLAY',verifyWait(prepared));
    return;
  }
  assert.equal(delivery.state,'PREPARED');
  const ack = {intentDigest:delivery.intentDigest,refId:delivery.refId,linkId:delivery.linkId,
    sourceDigest:delivery.sourceDigest,...run};
  await assert.rejects(acknowledgeDelivery({...context,ack:{...ack,intentDigest:'0'.repeat(64)}}),
    {code:'DELIVERY_ACK_INVALID'});
  await assert.rejects(acknowledgeDelivery({...context,ack:{...ack,sourceDigest:'0'.repeat(64)}}),
    {code:'DELIVERY_ACK_INVALID'});

  const start = performance.now();
  let reads = 0;
  do {
    assert.deepEqual((await readDelivery(context)).delivery,delivery);
    reads += 1;
    await delay(50);
  } while (performance.now() - start < waitMs);
  const saved = {intentDigest:delivery.intentDigest,sourceDigest:delivery.sourceDigest,
    elapsedMs:Math.floor(performance.now()-start),reads,rejected:2,...run};
  const marked = await scopedQuery(`UPDATE comind_pm.pm_research_sessions
    SET notes=jsonb_set(notes,ARRAY[$5::text],$2::jsonb,true)
    WHERE id=$1::uuid AND project_id=$4::uuid AND status='complete'
      AND notes->'rdepRetryDelivery'=$3::jsonb AND notes->($5::text) IS NULL
    RETURNING id`,[row.id,JSON.stringify(saved),JSON.stringify(delivery),project,proofKey]);
  assert.equal(marked.rows.length,1);
  const checked = await readDelivery(context);
  assert.deepEqual(checked.delivery,delivery);
  assert.deepEqual(verifyWait(checked),saved);
  emit('RDEP_MANAGED_ACK_WAIT_TIMEOUT',saved);
  process.kill(process.pid,'SIGKILL');
}

async function recover() {
  const before = await readDelivery(context);
  const wait = verifyWait(before);
  const d = before.delivery;
  const ack = d.ack ?? {intentDigest:d.intentDigest,refId:d.refId,linkId:d.linkId,sourceDigest:d.sourceDigest,...run};
  const result = await acknowledgeDelivery({...context,ack});
  assert.equal(result.delivery.state,'ACKNOWLEDGED');
  assert.equal(result.replayed,Boolean(d.ack));
  assert.deepEqual(verifyWait(result),wait);
  emit('RDEP_MANAGED_REPLACEMENT_ACK',{intentDigest:d.intentDigest,firstConsumer:result.delivery.ack.consumerRunId,replayed:result.replayed});
}

async function verify() {
  const actual = await readDelivery(context);
  const wait = verifyWait(actual);
  const d = actual.delivery;
  assert.equal(d.state,'ACKNOWLEDGED');
  const replay = await acknowledgeDelivery({...context,ack:d.ack});
  assert.equal(replay.replayed,true);
  assert.deepEqual(replay.delivery,d);
  const {rows} = await scopedQuery(`SELECT count(*)::int AS edges FROM comind_pm.pm_links
    WHERE project_id=$1 AND external_id=$2 AND metadata->>'source_ref_id'=$3`,[project,d.doi,d.refId]);
  assert.equal(rows[0].edges,1);
  const original = await readDelivery({queryFn:scopedQuery});
  assert.equal(original.delivery.ack.consumerRunId,'46598811515');
  emit('RDEP_MANAGED_ACK_RECONCILED',{intentDigest:d.intentDigest,waitRun:wait.consumerRunId,
    firstConsumer:d.ack.consumerRunId,pmEdges:1,replayed:true,originalIntentDigest:original.delivery.intentDigest});
}

try {
  await {withhold,recover,verify}[stage]();
} finally {
  await pool.end();
}
