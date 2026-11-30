import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { planApprovalInterruption } from '../dist/continuous-excellence/approval-interruption.js';
import { createTestLifecycleLedger } from '../dist/runbook/lifecycle-ledger.js';
import { evaluateLifecycle, runLifecycleCheck } from '../dist/runbook/lifecycle.js';

const here = dirname(fileURLToPath(import.meta.url));
const connectionString = process.env.AED_APPROVAL_PROOF_DATABASE_URL;
export function requireIsolatedTarget(value) {
  const target = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(target.protocol)
      || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
      || target.pathname !== '/comind_approval_process_proof' || target.search || target.hash)
    throw new Error('isolated_process_proof_database_required');
  return value;
}
const open = () => new pg.Pool({ connectionString: requireIsolatedTarget(connectionString), max: 2,
  connectionTimeoutMillis: 5000, query_timeout: 10000, statement_timeout: 10000 });
const baseline = operationId => ({ operationId, authority: 'authorized', platformConfirmation: 'not_required',
  providerReadback: 'not_applied', retryIsIdempotent: true, retryBudgetRemaining: true,
  independentWorkAvailable: true });
const observation = slot => ({ snapshot: { documentId: slot.volumeId, revisionId: 'synthetic-process-proof',
  tabs: [{ tabId: 't.0', body: { content: [{ endIndex: 11 }] } }] } });
const emit = value => process.stdout.write(JSON.stringify({ pid: process.pid, ...value }) + '\n');

async function act(mode, state) {
  let pool = open();
  try {
    const ledger = createTestLifecycleLedger(pool);
    const slot = mode === 'producer' || mode === 'recover' ? state.primary
      : mode === 'concurrent' ? state.concurrent : mode === 'retry' ? state.retry : state.blocked;
    if (mode === 'producer') {
      await runLifecycleCheck(slot, ledger, async () => observation(slot));
      // Deliberate post-commit loss: no receipt is returned to the parent.
      emit({ stage: 'producer_post_commit_exit', exit: 75 });
      process.exitCode = 75;
    } else if (mode === 'recover') {
      const receipt = await ledger.find(slot);
      assert.ok(receipt);
      const plan = planApprovalInterruption({ ...baseline(state.operationId), providerReadback: 'completed' });
      assert.equal(plan.decision, 'completed'); assert.equal(plan.affectedActionAllowed, false);
      // The existing runtime must short-circuit without a source re-fetch.
      const replay = await runLifecycleCheck(slot, ledger, async () => { throw new Error('source_must_not_be_called'); });
      assert.deepEqual(replay, receipt);
      emit({ stage: 'replacement_reconciled', decision: plan.decision, eventId: receipt.eventId, replayedWrite: false });
    } else if (mode === 'concurrent' || mode === 'retry') {
      const existing = await ledger.find(slot);
      const plan = planApprovalInterruption({ ...baseline(`${state.operationId}:${mode}`),
        providerReadback: existing ? 'completed' : 'not_applied' });
      const receipt = existing ?? (plan.affectedActionAllowed
        ? mode === 'concurrent'
          ? await ledger.record(evaluateLifecycle(slot, state.checkedAt, { kind: 'received', ...observation(slot) }))
          : await runLifecycleCheck(slot, ledger, async () => observation(slot)) : null);
      assert.ok(receipt);
      emit({ stage: mode, decision: plan.decision, eventId: receipt.eventId });
    } else if (mode === 'platform' || mode === 'unavailable') {
      let readback = 'not_applied';
      if (mode === 'unavailable') {
        // Simulate losing this client after interruption. A second independent
        // pool remains usable; unavailable readback is never inferred unapplied.
        await pool.end(); pool = null;
        await assert.rejects(ledger.find(slot)); readback = 'unavailable';
      } else assert.equal(await ledger.find(slot), null);
      const plan = planApprovalInterruption({ ...baseline(`${state.operationId}:${mode}`),
        providerReadback: readback, platformConfirmation: mode === 'platform' ? 'required' : 'not_required' });
      assert.equal(plan.affectedActionAllowed, false); assert.equal(plan.independentWorkAllowed, true);
      assert.equal(plan.decision, mode === 'platform' ? 'escalate' : 'reconcile');
      const independent = open();
      try {
        const independentSlot = state[`${mode}Independent`];
        const receipt = await runLifecycleCheck(independentSlot, createTestLifecycleLedger(independent),
          async () => observation(independentSlot));
        emit({ stage: mode, decision: plan.decision, affectedWrite: false,
          independentCompleted: true, eventId: receipt.eventId });
      } finally { await independent.end(); }
    } else if (mode === 'verify') {
      const expected = [state.primary, state.concurrent, state.retry, state.platformIndependent, state.unavailableIndependent];
      const { rows } = await pool.query(`SELECT source_ref,details,id,event_type,actor_type,consequential
        FROM comind_pm.pm_events ORDER BY source_ref`);
      assert.equal(rows.length, expected.length);
      for (const item of expected) {
        const matches = rows.filter(row => row.source_ref === `drb-003:test:${item.volumeId}:${item.scheduledFor}`);
        assert.equal(matches.length, 1); assert.equal(matches[0].event_type, 'verification');
        assert.equal(matches[0].actor_type, 'system'); assert.equal(matches[0].consequential, false);
        assert.equal(matches[0].details.size, 'below_review');
        assert.equal(matches[0].details.approximateUtf16Units, 10);
        assert.ok(matches[0].details.blockers.includes('rollover_evidence_incomplete'));
      }
      assert.equal(await ledger.find(state.blocked), null);
      emit({ stage: 'independent_consumer_verified', receipts: rows.length,
        primaryCount: 1, concurrentCount: 1, blockedCount: 0, modelRequests: 0,
        productionChanges: 0, consumerChatgptWake: false });
    } else throw new Error('unknown_process_proof_role');
  } finally { if (pool) await pool.end(); }
}

function child(role, statePath) {
  return new Promise((resolveChild, reject) => {
    const process = spawn(globalThis.process.execPath, [fileURLToPath(import.meta.url), '--child', role, statePath],
      { env: globalThis.process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timeout = setTimeout(() => { process.kill('SIGKILL'); reject(new Error('process_proof_child_timeout')); }, 30000);
    process.stdout.on('data', chunk => { out += chunk; });
    process.stderr.on('data', chunk => { err += chunk; });
    process.on('error', error => { clearTimeout(timeout); reject(error); });
    process.on('close', code => {
      clearTimeout(timeout);
      if (code !== (role === 'producer' ? 75 : 0)) reject(new Error(`process_proof_child_failed:${role}:${code}`));
      else resolveChild({ role, exitCode: code, events: out.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)),
        stderrEmpty: !err.trim() });
    });
  });
}

async function run() {
  requireIsolatedTarget(connectionString);
  const dir = await mkdtemp(join(tmpdir(), 'comind-approval-proof-'));
  const pool = open();
  try {
    const { rows } = await pool.query('SELECT current_database() AS name, current_setting(\'server_version_num\')::int AS version');
    assert.equal(rows[0].name, 'comind_approval_process_proof');
    assert.ok(rows[0].version >= 170000 && rows[0].version < 180000, 'PostgreSQL 17 required');
    // Dedicated synthetic schema. Refuse an existing schema instead of clearing it.
    await pool.query(`CREATE SCHEMA comind_pm;
      CREATE TABLE comind_pm.pm_projects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),project_key text);
      CREATE TABLE comind_pm.pm_work_items(id uuid PRIMARY KEY,project_id uuid,work_key text);
      CREATE TABLE comind_pm.pm_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),project_id uuid,work_item_id uuid,
        event_type text,actor text,actor_type text,source_system text,source_ref text,summary text,result_summary text,
        outcome text,next_action text,status_from text,status_to text,details jsonb,evidence jsonb,
        occurred_at timestamptz,consequential boolean);
      INSERT INTO comind_pm.pm_projects(project_key) VALUES('COMIND');`);
    const canonical = await readFile(resolve(here, '../../db/migrations/20261016_001_durable_runbook_foundation.sql'), 'utf8');
    const writer = canonical.match(/create or replace function comind_pm.record_runbook_event\([\s\S]*?\$\$;/i)?.[0];
    assert.ok(writer); await pool.query(writer);
    const operationId = randomUUID(), scheduledFor = new Date(Date.now() - 1000).toISOString();
    const slot = label => ({ volumeId: `synthetic-${label}-${operationId}`, scheduledFor });
    const state = { operationId, checkedAt: new Date().toISOString(), primary: slot('primary'), concurrent: slot('concurrent'), retry: slot('retry'),
      blocked: slot('blocked'), platformIndependent: slot('platform-independent'), unavailableIndependent: slot('unavailable-independent') };
    const path = join(dir, 'private-state.json'); await writeFile(path, JSON.stringify(state), { mode: 0o600 });
    const records = [];
    records.push(await child('producer', path));
    records.push(await child('recover', path));
    // Hold the actual canonical receipt lock until both independent writers
    // are waiting on it. Starting two processes alone does not prove a race.
    const blocker = await pool.connect();
    const lockKey = `COMIND:supabase:drb-003:test:${state.concurrent.volumeId}:${scheduledFor}`;
    await blocker.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [lockKey]);
    const competing = Promise.allSettled([child('concurrent', path), child('concurrent', path)]);
    let waiters = 0, raceError;
    try {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline) {
        waiters = +(await pool.query(`SELECT count(*) AS n FROM pg_locks
          WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)).rows[0].n;
        if (waiters >= 2) break;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.equal(waiters, 2, 'both independent writers must contend on the canonical lock');
    } catch (error) {
      raceError = error;
    } finally {
      await blocker.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [lockKey]); blocker.release();
    }
    const competingResults = await competing;
    if (raceError) throw raceError;
    for (const result of competingResults) {
      if (result.status === 'rejected') throw result.reason;
      records.push(result.value);
    }
    records.push(await child('retry', path));
    records.push(await child('platform', path));
    records.push(await child('unavailable', path));
    records.push(await child('verify', path));
    const recovered = records.find(r => r.role === 'recover').events[0];
    const concurrent = records.filter(r => r.role === 'concurrent').map(r => r.events[0]);
    assert.equal(new Set(concurrent.map(r => r.eventId)).size, 1);
    assert.equal(new Set(records.flatMap(r => r.events.map(e => e.pid))).size, records.length);
    const evidence = [ { operationId, observedAt: new Date().toISOString(), scope: 'isolated_synthetic_process_proof', databaseMajor: 17 }, ...records,
      { state: 'pass', producerExit: 75, recoveredEventId: recovered.eventId, concurrentReceiptCount: 1, concurrentLockWaiters: waiters,
        blockedWriteCount: 0, independentTasks: 2, allChildrenExited: true, unattendedHosting: false } ];
    const output = resolve(here, '../../artifacts/aed-approval-process-proof.jsonl');
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, evidence.map(e => JSON.stringify(e)).join('\n') + '\n');
    for (const entry of evidence) emit(entry);
  } finally { await pool.end(); await rm(dir, { recursive: true, force: true }); }
}

if (globalThis.process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (globalThis.process.argv[2] === '--child') await act(globalThis.process.argv[3], JSON.parse(await readFile(globalThis.process.argv[4], 'utf8')));
    else await run();
  } catch { console.error('Isolated approval process proof failed; no external fallback attempted.'); globalThis.process.exitCode = 1; }
}
