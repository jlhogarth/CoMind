import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleRunBookReader } from '../dist/runbook/lifecycle-google.js';
import { evaluateLifecycle } from '../dist/runbook/lifecycle.js';
import { getRunBookSchedulerConfig, runDueRunBookCheck, runGitHubRunBookCheck, runBoundGitHubCheck } from '../dist/runbook/lifecycle-scheduler.js';

const due = '2026-11-09T14:00:00.000Z';
const volumeId = 'synthetic-runbook';
const tab = (tabId, endIndex, childTabs) => ({
  tabProperties: { tabId }, documentTab: { body: { content: [{ endIndex }] } }, childTabs,
});

test('Google Viewer reads nested structural fields and permits measurement without revision', async () => {
  const read = createGoogleRunBookReader(volumeId, async () => 'test-viewer-token', async (url, options) => {
    assert.equal(url.origin, 'https://docs.googleapis.com');
    assert.equal(url.pathname, '/v1/documents/synthetic-runbook');
    assert.equal(url.searchParams.get('includeTabsContent'), 'true');
    assert.match(url.searchParams.get('fields'), /childTabs.*endIndex/);
    const fields = url.searchParams.get('fields');
    assert.equal(fields.split('(').length, fields.split(')').length);
    assert.doesNotMatch(fields, /textRun/);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer test-viewer-token');
    return Response.json({ documentId: volumeId, tabs: [tab('t.1', 300001, [tab('t.2', 40001, [tab('t.3', 2)])])] });
  });
  const plan = { documentId: volumeId, reviewedRevisionId: 'prior-revision', milestoneEvidence: 'test-milestone',
    archiveEvidence: 'test-archive', handoffEvidence: 'test-handoff', writerInventoryEvidence: 'test-writer',
    writers: [] };
  const evaluation = evaluateLifecycle({ volumeId, scheduledFor: due }, due, {
    kind: 'received', ...await read(), plan,
  });
  assert.equal(evaluation.approximateUtf16Units, 340001);
  assert.equal(evaluation.size, 'review');
  assert.equal(evaluation.rollover, 'blocked');
  assert.deepEqual(evaluation.blockers, ['revision_unverified']);
});

test('scheduler stays off unless explicitly bound to CoMind Test', () => {
  assert.equal(getRunBookSchedulerConfig({}), null);
  assert.throws(() => getRunBookSchedulerConfig({ DRB_RUNBOOK_SCHEDULER: 'test' }), /requires/);
  const binding = {
    DRB_RUNBOOK_SCHEDULER: 'test',
    DRB_RUNBOOK_GOOGLE_CREDENTIALS_FILE: 'synthetic-auth.json',
  };
  for (const database of ['postgres://test@localhost/postgres?sslmode=verify-full',
    'postgres://postgres@db.sbgfuanxiqepcoboxzcl.supabase.co/postgres?sslmode=verify-full']) {
    assert.throws(() => getRunBookSchedulerConfig({ ...binding, DRB_RUNBOOK_DATABASE_URL: database }), /CoMind Test/);
  }
  const database = 'postgres://comind_runbook_scheduler_login@db.sbgfuanxiqepcoboxzcl.supabase.co/postgres?sslmode=verify-full';
  assert.equal(getRunBookSchedulerConfig({ ...binding, DRB_RUNBOOK_DATABASE_URL: database }).database, database);
});

test('a scheduler tick records provider failure once and retries reuse the due-slot receipt', async () => {
  let stored;
  let tokenRequests = 0;
  const ledger = {
    find: async () => stored ?? null,
    record: async (evaluation) => (stored = { eventId: 'synthetic-receipt', evaluation }),
  };
  const read = createGoogleRunBookReader(volumeId, async () => {
    tokenRequests += 1;
    return null;
  });
  const execute = () => runDueRunBookCheck(volumeId, async () => due, ledger, read);
  const first = await execute();
  assert.equal(first.evaluation.size, 'unavailable');
  assert.deepEqual(await execute(), first);
  assert.equal(tokenRequests, 1);
});

test('manual dispatch checks the binding without consuming the automatic due slot', async () => {
  let stored;
  let receiptReads = 0;
  let writes = 0;
  const ledger = {
    find: async () => {
      receiptReads += 1;
      return stored ?? null;
    },
    record: async (evaluation) => {
      writes += 1;
      return (stored = { eventId: 'synthetic-receipt', evaluation });
    },
  };
  const readDocument = async () => ({
    snapshot: { documentId: volumeId, tabs: [{ tabId: 't.0', body: { content: [{ endIndex: 300001 }] } }] },
  });
  const execute = (event, read = readDocument) =>
    runGitHubRunBookCheck(event, volumeId, async () => due, ledger, read);

  const preflight = await execute('workflow_dispatch');
  assert.equal(preflight.size, 'review');
  assert.equal(preflight.receiptId, null);
  assert.equal(receiptReads, 1);
  const deniedRead = async () => { throw new Error('synthetic Viewer denial'); };
  await assert.rejects(execute('workflow_dispatch', deniedRead), /synthetic Viewer denial/);
  assert.equal(writes, 0);

  const scheduled = await execute('schedule');
  assert.equal(scheduled.event, 'schedule');
  assert.equal(scheduled.receiptId, 'synthetic-receipt');
  assert.deepEqual(await execute('schedule', deniedRead), scheduled);
  assert.equal(writes, 1);
});

test('both manual and scheduled runs resolve a fresh database volume for each tick', async () => {
  let generation = '1', volume = 'synthetic-first', ready = false;
  const readBinding = async () => ({ volume_id: volume, generation, monitor_ready: ready, due_at: new Date(due) });
  const reads = [], writes = [];
  const ledgerFor = gen => ({
    find: async () => null,
    record: async evaluation => { writes.push([gen, evaluation.volumeId]); return {eventId:'synthetic-receipt', evaluation}; }
  });
  const readerFor = id => async () => {
    reads.push(id);
    return {snapshot:{documentId:id,tabs:[{tabId:'t.0',body:{content:[{endIndex:2}]}}]}};
  };
  const run = event => runBoundGitHubCheck(event,readBinding,ledgerFor,readerFor);
  await assert.rejects(run('schedule'), /not ready/);
  assert.equal((await run('workflow_dispatch')).receiptId, null);
  assert.deepEqual(writes, []);
  volume = 'synthetic-second'; generation = '2'; ready = true;
  await run('schedule');
  assert.deepEqual(reads, ['synthetic-first','synthetic-second']);
  assert.deepEqual(writes, [['2','synthetic-second']]);
  await assert.rejects(runBoundGitHubCheck('workflow_dispatch',readBinding,ledgerFor,id => async () => {
    const result = await readerFor(id)(); generation = '3'; return result;
  }), /changed during observation/);
  assert.throws(() => getRunBookSchedulerConfig({DRB_RUNBOOK_SCHEDULER:'test',DRB_RUNBOOK_GOOGLE_DOC_ID:'synthetic-first'}), /retired/);
});
