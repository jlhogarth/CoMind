import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createGoogleRunBookWriter } from '../dist/runbook/write-google.js';
import { createRunBookWriteJournal, listUnresolvedRunBookWrites } from '../dist/runbook/write-journal.js';
import { triggerRunBookWrite } from '../dist/runbook/write-trigger.js';

const documentId = 'synthetic_volume';
const tabId = 't.0';
const appMode = {
  operationId: 'a-1', ownerRef: 'issue-667', payloadRef: 'private:checkpoint-a', text: 'Synthetic entry',
  mode: 'append', volumeId: documentId, tabId,
};

test('Docs adapter sends exact tab and revision and distinguishes a hard rejection', async () => {
  let response;
  let sent;
  const writer = createGoogleRunBookWriter(documentId, tabId, async () => 'fixture', async (url, init) => {
    assert.equal(url.origin, 'https://docs.googleapis.com');
    assert.equal(init.redirect, 'error');
    sent = { url, init };
    return response;
  });
  response = Response.json({ documentId, revisionId: 'revision-1', suggestionsViewMode: 'SUGGESTIONS_INLINE', tabs: [{
    tabProperties: { tabId }, documentTab: { body: { content: [{ paragraph: {
      elements: [{ textRun: { content: 'left' } }, { textRun: { content: 'right\n' } }],
    } }] } },
  }] });
  assert.deepEqual(await writer.read(documentId), {
    revision: 'revision-1', tabIds: [tabId], tabText: ['leftright\n'],
  });
  assert.equal(sent.url.searchParams.get('includeTabsContent'), 'true');
  assert.equal(sent.url.searchParams.get('suggestionsViewMode'), 'SUGGESTIONS_INLINE');

  const write = { volumeId: documentId, tabId, revision: 'revision-1', entry: 'entry' };
  response = Response.json({ error: { status: 'FAILED_PRECONDITION' } }, { status: 400 });
  assert.deepEqual(await writer.append(write), { state: 'refused', reason: 'provider_refusal', status: 400 });
  assert.deepEqual(JSON.parse(sent.init.body), {
    writeControl: { requiredRevisionId: 'revision-1' },
    requests: [{ insertText: { endOfSegmentLocation: { tabId }, text: '\nentry\n' } }],
  });
  response = Response.json({ error: { message: 'The provided revision ID does not match the current revision.' } }, { status: 400 });
  assert.equal((await writer.append(write)).reason, 'revision_conflict');
  response = Response.json({}, { status: 504 });
  assert.equal((await writer.append(write)).state, 'uncertain');
  response = Response.json({ documentId, replies: [{}] });
  assert.deepEqual(await writer.append(write), { state: 'accepted' });
  response = Response.json({ documentId, replies: [{}] });
  await assert.rejects(writer.read(documentId), /incomplete/);
});

test('operation references reject query strings before the journal or provider is touched', async () => {
  await assert.rejects(triggerRunBookWrite({ ...appMode, payloadRef: 'https://example.invalid/entry?access=fixture' }, {}, {}),
    /Invalid RunBook operation/);
});

const connectionString = process.env.DRB_WRITE_TEST_ADMIN_URL;
test('PostgreSQL journal preserves failures, survives replacement, and fences retries', { skip: !connectionString }, async t => {
  const { Pool } = await import('pg');
  const url = new URL(connectionString);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/drb_write_test' && !url.search);
  const admin = new Pool({ connectionString });
  t.after(() => admin.end());
  const version = await admin.query('SHOW server_version_num');
  assert.match(version.rows[0].server_version_num, /^17\d{4}$/);
  await admin.query(`do $$ begin
    if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  end $$`);
  for (const role of ['comind_runbook_scheduler_login', 'comind_runbook_console_login', 'service_role']) {
    await admin.query(`CREATE ROLE ${role} NOLOGIN NOINHERIT`);
  }
  await admin.query(`create schema comind_drb_test;
    create table comind_drb_test.runbook_binding(singleton boolean primary key, volume_id text not null);
    insert into comind_drb_test.runbook_binding values (true, 'synthetic_volume')`);
  for (const file of ['20261230_001_drb_write_failure_trigger.sql', 'verify_20261230_001_drb_write_failure_trigger.sql']) {
    await admin.query(await readFile(new URL(`../../db/migrations/${file}`, import.meta.url), 'utf8'));
  }
  await admin.query("ALTER ROLE comind_runbook_write_test LOGIN PASSWORD 'drb_isolated_ci_only'");
  url.username = 'comind_runbook_write_test';
  url.password = 'drb_isolated_ci_only';
  const writerUrl = url.toString();
  const pool = new Pool({ connectionString: writerUrl });
  t.after(() => pool.end());
  assert.equal((await pool.query('SELECT current_user')).rows[0].current_user, 'comind_runbook_write_test');
  await assert.rejects(pool.query('CREATE TABLE comind_drb_write_test.other_data (id int)'), /permission denied/);
  for (const role of ['anon', 'authenticated', 'comind_runbook_scheduler_login', 'comind_runbook_console_login', 'service_role']) {
    const client = await admin.connect();
    try {
      await client.query(`SET ROLE ${role}`);
      await assert.rejects(listUnresolvedRunBookWrites(client), /permission denied/);
      await assert.rejects(client.query('SELECT payload_ref, first_conflict FROM comind_drb_write_test.operations'), /permission denied/);
    } finally {
      await client.query('RESET ROLE');
      client.release();
    }
  }
  const journal = createRunBookWriteJournal(pool);
  const inspect = async operation => (await admin.query(
    'SELECT state,attempts,reason,first_failure FROM comind_drb_write_test.operations WHERE operation_id=$1', [operation],
  )).rows[0];

  let uploads = 0;
  let byId = '';
  let outcome = { state: 'accepted' };
  let readFails = false;
  const provider = {
    async read() {
      if (readFails) throw new Error('test read failure');
      return { revision: `rev-${uploads}`, tabIds: [tabId], tabText: [byId] };
    },
    async append({ revision, entry }) {
      assert.equal(revision, `rev-${uploads}`);
      uploads++;
      if (outcome.state === 'accepted') byId += `\n${entry}\n`;
      return outcome;
    },
  };
  const run = (operationId, mode = 'append', extra = {}) => triggerRunBookWrite(
    { ...appMode, operationId, mode, ...extra }, provider, journal,
  );

  assert.equal((await run('legacy-binding')).reason, 'active_destination_not_ready');
  assert.equal(uploads, 0);
  await admin.query('ALTER TABLE comind_drb_test.runbook_binding ADD COLUMN monitor_ready boolean NOT NULL DEFAULT true');

  assert.equal((await run('ordinary')).state, 'saved');
  assert.equal(await inspect('ordinary'), undefined);
  assert.equal((await run('ordinary')).state, 'reconciled');
  assert.equal(uploads, 1);

  let providerEntered;
  let finishWrite;
  const providerInFlight = new Promise(resolve => { providerEntered = resolve; });
  const finish = new Promise(resolve => { finishWrite = resolve; });
  const inFlight = triggerRunBookWrite({ ...appMode, operationId: 'in-flight' }, {
    ...provider, async append(args) { providerEntered(); await finish; return provider.append(args); },
  }, journal);
  try {
    await providerInFlight;
    assert.deepEqual(await run('in-flight'), { state: 'busy' });
    const competing = await admin.connect();
    try {
      await competing.query("SET lock_timeout = '300ms'");
      await assert.rejects(competing.query('UPDATE comind_drb_test.runbook_binding SET monitor_ready=false'), /lock timeout/);
      await competing.query('RESET lock_timeout');
    } finally { competing.release(); }
  } finally { finishWrite(); }
  assert.equal((await inFlight).state, 'saved');

  outcome = { state: 'refused', reason: 'provider_refusal', status: 400 };
  assert.equal((await run('hard-refusal')).state, 'refused');
  readFails = true;
  assert.equal((await run('hard-refusal', 'retry')).reason, 'provider_refusal');
  readFails = false;
  assert.equal((await run('hard-refusal', 'retry')).reason, 'provider_refusal');
  assert.equal((await inspect('hard-refusal')).attempts, 1);
  await assert.rejects(pool.query("DELETE FROM comind_drb_write_test.operations WHERE operation_id='hard-refusal'"),
    /failure history cannot be deleted/);

  outcome = { state: 'refused', reason: 'revision_conflict', status: 400 };
  assert.equal((await run('rev')).state, 'refused');
  readFails = true;
  assert.equal((await run('rev', 'retry')).reason, 'readback_unavailable');
  assert.equal((await inspect('rev')).attempts, 1);
  readFails = false;
  outcome = { state: 'accepted' };
  assert.equal((await run('rev', 'retry')).state, 'reconciled');
  assert.deepEqual(await inspect('rev'), {
    state: 'resolved', attempts: 2, reason: 'verified_present', first_failure: 'revision_conflict',
  });
  await assert.rejects(pool.query("UPDATE comind_drb_write_test.operations SET state='pending' WHERE operation_id='rev'"),
    /history cannot be rewritten/);

  outcome = { state: 'uncertain', reason: 'acknowledgment_unknown' };
  assert.equal((await run('retry-limit')).state, 'uncertain');
  assert.equal((await run('retry-limit', 'retry')).state, 'uncertain');
  assert.equal((await run('retry-limit', 'retry')).state, 'uncertain');
  assert.equal((await inspect('retry-limit')).attempts, 2);
  assert.equal((await run('retry-limit', 'retry', { volumeId: 'successor' })).reason, 'active_destination_changed');

  const directory = await mkdtemp(join(tmpdir(), 'runbook-write-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filename = join(directory, 'provider-entry.txt');
  const request = { ...appMode, operationId: 'process-lost-ack' };
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import { writeFile } from 'node:fs/promises';
    import { Pool } from 'pg';
    import { createRunBookWriteJournal } from './dist/runbook/write-journal.js';
    import { triggerRunBookWrite } from './dist/runbook/write-trigger.js';
    const pool = new Pool({ connectionString: process.env.DRB_WRITE_FIXTURE_URL });
    const request = JSON.parse(process.env.DRB_WRITE_FIXTURE_REQUEST);
    await triggerRunBookWrite(request, {
      async read() { return { revision: 'r1', tabIds: [request.tabId], tabText: [''] }; },
      async append({ entry }) {
        await writeFile(process.env.DRB_WRITE_FIXTURE_ENTRY, entry, { flag: 'wx', mode: 0o600 });
        process.exit(75);
      },
    }, createRunBookWriteJournal(pool));
  `], { cwd: new URL('../', import.meta.url), env: {
    ...process.env, DRB_WRITE_FIXTURE_URL: writerUrl,
    DRB_WRITE_FIXTURE_REQUEST: JSON.stringify(request), DRB_WRITE_FIXTURE_ENTRY: filename,
  } });
  const exit = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  assert.equal(exit, 75);
  assert.deepEqual(await inspect(request.operationId), {
    state: 'pending', attempts: 1, reason: 'append_pending', first_failure: null,
  });
  const committedEntry = await readFile(filename, 'utf8');
  const rebound = {
    async read() { return { revision: 'r2', tabIds: [tabId], tabText: [committedEntry] }; },
    async append() { assert.fail('Committed write must not be replayed'); },
  };
  assert.equal((await triggerRunBookWrite({ ...request, mode: 'retry' }, rebound, journal)).state, 'reconciled');
  assert.deepEqual(await inspect(request.operationId), {
    state: 'resolved', attempts: 1, reason: 'verified_present', first_failure: 'acknowledgment_unknown',
  });
  await writeFile(filename, committedEntry + '\n' + committedEntry);
  const duplicate = {
    async read() { return { revision: 'r3', tabIds: [tabId], tabText: [await readFile(filename, 'utf8')] }; },
    async append() { assert.fail('Duplicate marker must not dispatch'); },
  };
  // Copy the same operation under a fresh journal fixture to exercise unresolved duplicates.
  assert.equal((await triggerRunBookWrite({ ...request, operationId: 'other' }, {
    ...duplicate, async read() {
      const snapshot = await duplicate.read();
      return { ...snapshot, tabText: [snapshot.tabText[0].replaceAll(request.operationId, 'other')] };
    },
  }, journal)).reason, 'marker_conflict_duplicate_exact');

  const evidence = async id => (await admin.query(
    'SELECT first_conflict, last_observation, conflict_history FROM comind_drb_write_test.operations WHERE operation_id=$1', [id],
  )).rows[0];
  const held = await evidence('other');
  assert.equal(held.first_conflict.kind, 'duplicate_exact');
  assert.equal(held.first_conflict.revision, 'r3');
  assert.equal(held.first_conflict.exact, 2);
  assert.deepEqual(held.conflict_history, [held.first_conflict]);
  assert.equal(held.first_conflict.volumeId, documentId);
  assert.equal((await inspect('retry-limit')).reason, 'retry_exhausted_absent');
  const list = await listUnresolvedRunBookWrites(pool);
  const listed = list.unresolved.find(row => row.operation_id === 'other');
  assert.equal(listed.first_conflict_kind, 'duplicate_exact');
  for (const key of ['owner_ref', 'payload_ref', 'payload_digest', 'first_conflict', 'last_observation', 'conflict_history', 'volume_id', 'tab_id']) {
    assert.equal(Object.hasOwn(listed, key), false);
  }
  await assert.rejects(pool.query("UPDATE comind_drb_write_test.operations SET first_conflict=NULL WHERE operation_id='other'"),
    /history cannot be rewritten/);
  await assert.rejects(pool.query("UPDATE comind_drb_write_test.operations SET conflict_history='[]' WHERE operation_id='other'"),
    /history cannot be rewritten/);

  // A new divergent revision is retained alongside the first exact-duplicate conflict.
  const otherEntry = '[RUNBOOK-OP:other]\nSynthetic entry\n[/RUNBOOK-OP:other]';
  const changed = { ...duplicate, async read() {
    return { revision: 'r3b', tabIds: [tabId], tabText: [otherEntry.replace('Synthetic entry', 'different')] };
  } };
  assert.equal((await triggerRunBookWrite({ ...request, operationId: 'other', mode: 'retry' }, changed, journal)).reason,
    'marker_conflict_divergent_content');
  const after = await evidence('other');
  assert.equal(after.first_conflict.revision, 'r3');
  assert.equal(after.last_observation.revision, 'r3b');
  assert.equal(after.conflict_history.length, 2);

  const successorRequest = { ...appMode, operationId: 'hard-refusal', mode: 'reconcile', volumeId: 'successor' };
  const verifiedSuccessor = {
    async read(id) {
      const moved = '[RUNBOOK-OP:hard-refusal]\nSynthetic entry\n[/RUNBOOK-OP:hard-refusal]';
      return { revision: 'r4', tabIds: [tabId], tabText: [id === 'successor' ? moved : ''] };
    },
    async append() { assert.fail('Successor reconciliation is read-only'); },
  };
  assert.equal((await triggerRunBookWrite(successorRequest, verifiedSuccessor, journal)).reason, 'active_destination_not_ready');
  assert.equal((await evidence('hard-refusal')).last_observation.target, 'successor');
  assert.equal((await evidence('hard-refusal')).last_observation.kind, 'unavailable');
  await admin.query("UPDATE comind_drb_test.runbook_binding SET volume_id='successor'");
  const unavailableSuccessor = { ...verifiedSuccessor, async read(id) {
    if (id === 'successor') throw new Error('private provider failure');
    return verifiedSuccessor.read(id);
  } };
  assert.equal((await triggerRunBookWrite(successorRequest, unavailableSuccessor, journal)).reason, 'successor_readback_unavailable');
  assert.equal((await inspect('hard-refusal')).first_failure, 'provider_refusal');
  assert.equal((await evidence('hard-refusal')).last_observation.target, 'successor');
  assert.equal((await evidence('hard-refusal')).last_observation.kind, 'unavailable');
  assert.equal((await triggerRunBookWrite(successorRequest, verifiedSuccessor, journal)).state, 'reconciled');
  const destination = await admin.query(
    "SELECT reason, resolved_volume_id, resolved_tab_id FROM comind_drb_write_test.operations WHERE operation_id='hard-refusal'",
  );
  assert.deepEqual(destination.rows[0], {
    reason: 'verified_on_successor', resolved_volume_id: 'successor', resolved_tab_id: tabId,
  });
});

// Deterministic state-machine fixtures run without credentials or a PostgreSQL service.
// Real PostgreSQL assertions above verify the same journal and role boundary in CI.
function memoryJournal() {
  let record;
  const journal = {
    async withOperation(op, run) {
      const created = !record;
      record ??= { ...op, attempts: 0, state: 'pending', reason: null, first_failure: null };
      return run({
        record: { ...record },
        async withReadyVolume(_volume, action) { return action(); },
        async update(state, reason, attempts, _status, _target, evidence) {
          Object.assign(record, { state, reason, attempts });
          if (['refused', 'uncertain'].includes(state)) record.first_failure ??= reason;
          if (evidence) {
            record.last_observation = evidence;
            if (!['present', 'absent', 'unavailable'].includes(evidence.kind)) record.first_conflict ??= evidence;
          }
        },
        async clear() { record = undefined; },
      }, created);
    },
  };
  return { journal, inspect: () => record };
}
const exactEntry = '[RUNBOOK-OP:a-1]\nSynthetic entry\n[/RUNBOOK-OP:a-1]';
const snapshot = (text, revision = 'rev-observed') => ({ revision, tabIds: [tabId], tabText: [text] });
for (const [kind, observed] of [
  ['duplicate_exact', exactEntry + '\n' + exactEntry],
  ['duplicate_divergent', exactEntry + '\n' + exactEntry.replace('Synthetic entry', 'private divergent text')],
  ['incomplete_markers', '[RUNBOOK-OP:a-1]'],
  ['divergent_content', exactEntry.replace('Synthetic entry', 'private divergent text')],
]) {
  test('precise conflict hold: ' + kind, async () => {
    const { journal, inspect } = memoryJournal();
    const result = await triggerRunBookWrite(appMode, {
      async read() { return snapshot(observed); },
      async append() { assert.fail('ambiguous marker must not dispatch'); },
    }, journal);
    assert.deepEqual(result, { state: 'refused', reason: 'marker_conflict_' + kind });
    const first = inspect().first_conflict;
    assert.equal(first.kind, kind);
    assert.equal(first.revision, 'rev-observed');
    assert.match(first.revisionDigest, /^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(first).includes('private divergent text'));
    const later = await triggerRunBookWrite({ ...appMode, mode: 'reconcile' }, {
      async read() { return snapshot(exactEntry, 'rev-corrected'); },
      async append() { assert.fail('reconcile is read-only'); },
    }, journal);
    assert.equal(later.state, 'reconciled');
    assert.equal(inspect().first_conflict.revision, 'rev-observed');
    assert.equal(inspect().last_observation.revision, 'rev-corrected');
  });
}
test('exact marker on wrong tab is held, unsafe revision is fingerprinted only', async () => {
  const { journal, inspect } = memoryJournal();
  const result = await triggerRunBookWrite(appMode, {
    async read() { return { revision: 'unsafe revision?secret=fixture', tabIds: [tabId, 't.other'], tabText: ['', exactEntry] }; },
    async append() { assert.fail('wrong tab must not dispatch'); },
  }, journal);
  assert.equal(result.reason, 'marker_conflict_wrong_tab');
  assert.equal(inspect().first_conflict.revision, null);
  assert.match(inspect().first_conflict.revisionDigest, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(inspect().first_conflict).includes('secret=fixture'));
});
for (const [kind, expected] of [
  ['absent', 'retry_exhausted_absent'],
  ['unavailable', 'retry_exhausted_readback_unavailable'],
  ['divergent', 'marker_conflict_divergent_content'],
]) {
  test('second dispatch accepted but recovery readback is ' + kind, async () => {
    const { journal, inspect } = memoryJournal();
    let writes = 0;
    const provider = {
      async read() {
        if (writes === 2) {
          if (kind === 'unavailable') throw new Error('private provider error');
          if (kind === 'divergent') return snapshot(exactEntry.replace('Synthetic entry', 'different'), 'rev-2');
        }
        return snapshot('', 'rev-' + writes);
      },
      async append() { return ++writes === 1 ? { state: 'uncertain', reason: 'acknowledgment_unknown' } : { state: 'accepted' }; },
    };
    await triggerRunBookWrite(appMode, provider, journal);
    const outcome = await triggerRunBookWrite({ ...appMode, mode: 'retry' }, provider, journal);
    assert.equal(outcome.reason, expected);
    assert.equal(inspect().attempts, 2);
    assert.equal(inspect().last_observation.target, 'recovery');
    assert.equal(inspect().first_failure, 'acknowledgment_unknown');
    await triggerRunBookWrite({ ...appMode, mode: 'retry' }, provider, journal);
    assert.equal(writes, 2);
    const resolved = await triggerRunBookWrite({ ...appMode, mode: 'reconcile' }, {
      async read() { return snapshot(exactEntry, 'rev-visible'); },
      async append() { assert.fail('read-only resolution'); },
    }, journal);
    assert.equal(resolved.state, 'reconciled');
  });
}


test('suggested-only marker never resolves or dispatches, even across retry', async () => {
  const { journal, inspect } = memoryJournal();
  await triggerRunBookWrite(appMode, {
    async read() { return snapshot(''); },
    async append() { return { state: 'uncertain', reason: 'acknowledgment_unknown' }; },
  }, journal);
  let content = { content: exactEntry, suggestedInsertionIds: ['fixture-pending'] };
  let mode = 'SUGGESTIONS_INLINE';
  const writer = createGoogleRunBookWriter(documentId, tabId, async () => 'fixture', async (url, init) => {
    assert.equal(init.method, 'GET', 'suggested content must never be replayed');
    assert.equal(url.searchParams.get('suggestionsViewMode'), 'SUGGESTIONS_INLINE');
    return Response.json({ documentId, revisionId: 'rev-suggestion', suggestionsViewMode: mode,
      tabs: [{ tabProperties: { tabId }, documentTab: { body: { content: [{ paragraph: {
        elements: [{ textRun: content }],
      } }] } } }] });
  });
  for (const action of ['reconcile', 'retry']) {
    const result = await triggerRunBookWrite({ ...appMode, mode: action }, writer, journal);
    assert.equal(result.reason, 'readback_unavailable');
    assert.equal(inspect().state, 'uncertain');
    assert.equal(inspect().attempts, 1);
    assert.equal(inspect().last_observation.blocker, 'pending_content_suggestions');
    assert.equal(inspect().last_observation.revision, 'rev-suggestion');
    assert.ok(!JSON.stringify(inspect().last_observation).includes('fixture-pending'));
  }
  content = { content: exactEntry, suggestedDeletionIds: ['fixture-delete'] };
  assert.equal((await triggerRunBookWrite({ ...appMode, mode: 'reconcile' }, writer, journal)).reason, 'readback_unavailable');
  mode = 'PREVIEW_WITH_SUGGESTIONS_ACCEPTED';
  content = { content: exactEntry };
  assert.equal((await triggerRunBookWrite({ ...appMode, mode: 'reconcile' }, writer, journal)).reason, 'readback_unavailable');
  assert.equal(inspect().last_observation.blocker, 'unexpected_suggestions_view');
  mode = 'SUGGESTIONS_INLINE';
  assert.equal((await triggerRunBookWrite({ ...appMode, mode: 'reconcile' }, writer, journal)).state, 'reconciled');
  assert.equal(inspect().attempts, 1);
});
