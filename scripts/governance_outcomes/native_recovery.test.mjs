import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { recoverBoundNativeTask } from './native_recovery.mjs';

// Run against the actual #600 adapter, not a replacement implementation.
// Until the owning PR is merged, the test runner supplies its pinned file.
const adapter = process.env.COMIND_NCAP_ADAPTER_PATH;
assert.ok(adapter, 'Supply the exact #600 adapter via COMIND_NCAP_ADAPTER_PATH');
const { observeNativeTask } = await import(pathToFileURL(adapter).href);

const t = Date.parse('2026-12-30T20:00:00Z');
const task = '00000000-0000-4000-8000-000000000001';
const binding = {
  task, origin: '00000000-0000-4000-8000-000000000002',
  request: '00000000-0000-4000-8000-000000000003',
  grant: '00000000-0000-4000-8000-000000000004',
  revision: 'b'.repeat(40), author_run: 11, reviewer_run: 12, epoch: 2,
  native_task_id: 'synthetic-native-id', native_server_id: 'fixture-server',
  native_principal: 'fixture-owner', scope: 'test', state: 'leased',
  active: true, paused: false, revoked: false,
  issued_at: t - 5000, expires_at: t + 30000, lease_expires_at: t + 10000,
};
const draft = 'A synthetic governed checklist. '.repeat(4);
const result = { content: [{ type: 'text', text: draft }] };
const complete = { taskId: binding.native_task_id, status: 'completed', result };

function fixture({snap = complete, before = binding, after = before, error, clock = () => t} = {}) {
  let reads = 0;
  const calls = [];
  const extension = {
    async waitFor(id, {onUpdate}) {
      calls.push(id);
      if (error) throw Error('replacement disconnected');
      onUpdate(snap);
      return snap;
    },
    async callTool() { assert.fail('must not submit'); },
    async cancel() { assert.fail('must not cancel'); },
  };
  const args = {
    task, session: {serverId: binding.native_server_id, principal: binding.native_principal, extension},
    readBinding: async () => reads++ === 0 ? before : after,
    observeNativeTask, now: clock,
  };
  return {args, calls, reads: () => reads};
}

test('exact bound native result is only a candidate, with canonical body digest', async () => {
  const f = fixture();
  const out = await recoverBoundNativeTask(f.args);
  assert.equal(out.state, 'candidate');
  assert.equal(out.draft, draft);
  assert.equal(out.evidence.digest, createHash('sha256').update(draft).digest('hex'));
  assert.equal(out.evidence.epoch, binding.epoch);
  assert.equal(out.evidence.native_task_id, binding.native_task_id);
  assert.equal(f.reads(), 2);
  assert.deepEqual(f.calls, [binding.native_task_id]);
  assert.equal('token' in out.evidence, false);
});

test('missing, foreign or expired authority rejects before touching native task', async () => {
  for (const before of [null, {...binding, active:false}, {...binding, revoked:true},
    {...binding, paused:true}, {...binding, scope:'production'}, {...binding, epoch:0},
    {...binding, lease_expires_at:t}, {...binding, expires_at:t}, {...binding, native_principal:'foreign'},
    {...binding, native_server_id:'different'}, {...binding, reviewer_run:binding.author_run},
    {...binding, native_task_id:undefined}]) {
    const f = fixture({before});
    assert.equal((await recoverBoundNativeTask(f.args)).state, 'held');
    assert.deepEqual(f.calls, []);
  }
});

test('changed or revoked canonical claim after native observation blocks candidate', async () => {
  for (const after of [{...binding, epoch:3}, {...binding, revoked:true},
    {...binding, native_task_id:'different'}, {...binding, grant:binding.task},
    {...binding, revision:'c'.repeat(40)}, {...binding, origin:binding.task},
    {...binding, lease_expires_at:t}, null]) {
    const f = fixture({after});
    assert.equal((await recoverBoundNativeTask(f.args)).reason, 'binding_changed_during_observation');
    assert.deepEqual(f.calls, [binding.native_task_id]);
  }
});

test('lease expiry during observation holds even with identical persisted record', async () => {
  let n = 0;
  const f = fixture({clock: () => n++ ? binding.lease_expires_at : t});
  assert.equal((await recoverBoundNativeTask(f.args)).state, 'held');
});

test('terminal failure, cancel, input-required and malformed native outputs are not drafts', async () => {
  for (const status of ['failed','cancelled','input_required']) {
    const f = fixture({snap:{taskId:binding.native_task_id,status}});
    const out = await recoverBoundNativeTask(f.args);
    assert.equal(out.state, status === 'input_required' ? 'held' : status);
    assert.equal('draft' in out, false);
  }
  for (const snap of [{...complete,taskId:'different'}, {...complete,result:{isError:true}},
    {...complete,result:{content:[{type:'text',text:'short'}]}}]) {
    assert.equal((await recoverBoundNativeTask(fixture({snap}).args)).state,'held');
  }
});

test('interruption holds; replacement observes same ID without new submission', async () => {
  const first = fixture({error:true});
  assert.equal((await recoverBoundNativeTask(first.args)).state,'held');
  const replacement = fixture();
  assert.equal((await recoverBoundNativeTask(replacement.args)).state,'candidate');
  assert.deepEqual(first.calls, replacement.calls);
});

test('native candidate crosses actual existing Python relay only after independent canonical review', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const f = fixture();
  const observed = await recoverBoundNativeTask(f.args);
  assert.equal(observed.state, 'candidate');
  const input = {
    binding: {...binding, exact_readback:true}, candidate: observed.evidence,
    time: t, body: observed.draft,
  };
  const program = `
import sys, json, hashlib
from datetime import datetime, timezone, timedelta
from forge_relay import propose_recovered
x=json.load(sys.stdin)
b=x["binding"]; c=x["candidate"]
now=datetime.fromtimestamp(x["time"]/1000,timezone.utc)
common={k:b[k] for k in ("task","revision","author_run")}
enrollment=dict(common,scope="test",origin=b["origin"],reviewer_run=b["reviewer_run"],
    request=b["request"],grant=b["grant"],
    active=True,paused=False,revoked=False,issued_at=now-timedelta(seconds=1),
    expires_at=now+timedelta(seconds=30))
# Synthetic independent stored output and reviewer projection, not model assertions.
digest=hashlib.sha256(x["body"].encode()).hexdigest()
out=dict(common,epoch=b["epoch"],digest=digest,grant=b["grant"])
review=dict(common,reviewer_run=b["reviewer_run"],digest=digest,qualified=True,verdict="ACCEPT")
dest=dict(scope="test",origin=b["origin"],exact_binding=True)
key=hashlib.sha256(json.dumps(["foundry-test-return-v1",b["task"],b["origin"]],
    separators=(",",":")).encode()).hexdigest()
delivery=dict(key=key,exact_readback=True,occurrences=0,state="absent")
def run(r,d):
    return propose_recovered(enrollment,out,r,dest,d,native_binding=b,native_candidate=c,now=now)
print(json.dumps([run(None,delivery),run(review,delivery),
    run(review,dict(delivery,state="delivered",occurrences=1,message_id="synthetic-readback",
                    digest=digest,destination=b["origin"],independent=True))]))
`;
  const proc = spawnSync('python3', ['-c', program], {
    cwd:fileURLToPath(new URL('.', import.meta.url)), input:JSON.stringify(input), encoding:'utf8',
  });
  assert.equal(proc.status, 0, proc.stderr);
  const [unreviewed, accepted, replay] = JSON.parse(proc.stdout);
  assert.equal(unreviewed[0], 'hold');
  assert.equal(accepted[0], 'eligible for outbox');
  assert.equal(accepted[1].digest, observed.evidence.digest);
  assert.equal(replay[0], 'already delivered');
  assert.equal(replay[1], accepted[1].key);
});
