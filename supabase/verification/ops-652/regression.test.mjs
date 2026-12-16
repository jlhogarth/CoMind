import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migrations = [
  '20261213043602_ops_652_test_scheduler_guard.sql',
  '20261213044204_ops_652_verify_scheduler_pause.sql',
  '20261215200000_ops_652_reconcile_scheduler_recovery.sql',
];
const fixture = await readFile(new URL('fixture.sql', import.meta.url), 'utf8');
const verification = await readFile(new URL('../ops_652_verify.sql', import.meta.url), 'utf8');
const sqlMigrations = await Promise.all(migrations.map(name =>
  readFile(new URL('../../migrations/' + name, import.meta.url), 'utf8')));

async function setup(t, upgrade = true) {
  const db = new PGlite();
  t.after(() => db.close());
  // This PGlite release boots into template1. Name the in-memory fixture
  // database postgres so the real migration preflight runs without edits.
  await db.query("update pg_database set datname='fixture_unused_postgres' where datname='postgres'");
  await db.query("update pg_database set datname='postgres' where datname='template1'");
  assert.equal((await db.query('select current_database() as name')).rows[0].name, 'postgres');
  await db.exec(fixture);
  for (const sql of sqlMigrations.slice(0, upgrade ? 3 : 2)) await db.exec(sql);
  const rows = async (sql, params) => (await db.query(sql, params)).rows;
  const [broken, healthy] = await rows('select jobid from cron.job order by jobid limit 2')
    .then(jobs => jobs.map(job => job.jobid));
  const inspect = () => db.exec('select ops_guard.inspect()');
  const tick = async job => (await rows('select fixture.tick($1) as run', [job]))[0].run;
  const health = async job => (await rows('select * from ops_guard.health where job=$1', [job]))[0];
  const active = async job => (await rows('select active from cron.job where jobid=$1', [job]))[0].active;
  const events = job => rows('select run,kind,failures,identical from ops_guard.events where job=$1 order by run,kind', [job]);
  async function failure(job, code = '22P02', status = 'failed') {
    return (await rows(`insert into cron.job_run_details(jobid,command,status,return_message,end_time)
      select jobid,command,$2,$3,case when $2='failed' then clock_timestamp() end
      from cron.job where jobid=$1 returning runid`, [job, status, code]))[0].runid;
  }
  const schedule = async name => (await rows(
    "select cron.schedule($1,'* * * * *','select fixture.legacy_delivery()') as job",
    [name]))[0].job;
  return { db, rows, broken, healthy, inspect, tick, health, active, events, failure, schedule };
}

test('reproduces the Branding text cast failure and verifies the guarded delivery contract', async t => {
  const f = await setup(t);
  const version = await f.rows('show server_version');
  t.diagnostic('PostgreSQL engine ' + version[0].server_version);
  await assert.rejects(f.db.exec('select fixture.legacy_delivery()'), { code: '22P02' });
  await f.db.exec(`insert into fixture.assignment values
    ('malformed','AGCOL-004 / Reviewer','{'),
    ('null','AGCOL-004 / Reviewer',null),
    ('scalar','AGCOL-004 / Reviewer','42'),
    ('wrong-profile','AGCOL-004 / Reviewer','{"profile_id":"other","brief":{"deps":["Author"]}}'),
    ('wrong-dep','AGCOL-004 / Reviewer','{"profile_id":"reviewer","brief":{"deps":["Other"]}}'),
    ('wrong-title','BRAND-TEST / Identity','{"profile_id":"reviewer","brief":{"deps":["Author"]}}')`);
  await f.db.exec('select fixture.guarded_delivery(); select fixture.guarded_delivery()');
  assert.deepEqual(await f.rows('select assignment_id from fixture.delivery'), [{ assignment_id: 'valid' }]);
});

test('warns once at three, suspends at five, and keeps the healthy job running', async t => {
  const f = await setup(t);
  for (let attempt = 1; attempt <= 5; attempt++) {
    assert.ok(await f.tick(f.broken));
    assert.ok(await f.tick(f.healthy));
    await f.inspect();
    const events = await f.events(f.broken);
    assert.equal(events.filter(e => e.kind === 'escalate').length, attempt >= 3 ? 1 : 0);
    assert.equal(events.filter(e => e.kind === 'paused').length, attempt === 5 ? 1 : 0);
    assert.equal(await f.active(f.broken), attempt < 5);
    assert.equal(await f.active(f.healthy), true);
  }
  const snapshot = await f.events(f.broken);
  assert.equal(snapshot.find(e => e.kind === 'escalate').identical, 3);
  assert.equal(snapshot.find(e => e.kind === 'paused').identical, 5);
  for (let i = 0; i < 10; i++) {
    assert.equal(await f.tick(f.broken), null);
    assert.ok(await f.tick(f.healthy));
    await f.inspect();
  }
  assert.deepEqual(await f.events(f.broken), snapshot);
  assert.deepEqual(await f.rows('select count(*)::int as n from fixture.healthy_receipts'), [{ n: 15 }]);
  assert.equal((await f.health(f.healthy)).last_result, 'succeeded');
  await f.db.exec(verification);
});

test('mixed failures do not warn; a new identical streak does, and success resets it', async t => {
  const f = await setup(t);
  for (const code of ['22P02', '22023', '23505', '23505']) await f.failure(f.broken, code);
  await f.inspect();
  assert.equal((await f.events(f.broken)).some(e => e.kind === 'escalate'), false);
  const run = await f.failure(f.broken, '23505');
  await f.inspect();
  assert.deepEqual((await f.events(f.broken)).find(e => e.kind === 'escalate'),
    { run, kind: 'escalate', identical: 3, failures: 5 });
  await f.rows("update cron.job_run_details set status='succeeded',return_message=null where runid=$1",
    [await f.failure(f.broken)]);
  await f.inspect();
  assert.equal((await f.health(f.broken)).identical, 0);
  assert.equal((await f.events(f.broken)).filter(e => e.kind === 'success_after_failure').length, 1);
  await f.failure(f.broken, '23505');
  await f.inspect();
  assert.equal((await f.health(f.broken)).identical, 1);
  assert.equal(await f.active(f.broken), true);
  await f.db.exec(verification);
});

test('a newly registered job inherits protection without job-specific policy', async t => {
  const f = await setup(t);
  const future = await f.schedule('new-job-after-guard-install');
  assert.equal(await f.health(future), undefined);
  for (let i = 0; i < 5; i++) {
    await f.tick(future);
    await f.inspect();
  }
  assert.equal(await f.active(future), false);
  assert.deepEqual((await f.events(future)).filter(e => ['escalate', 'paused'].includes(e.kind))
    .map(e => [e.kind, e.identical]), [['escalate', 3], ['paused', 5]]);
  assert.equal(await f.active(f.broken), true);
  assert.equal(await f.active(f.healthy), true);
});

test('preserves a pre-existing inactive job and does not adopt it as a guard pause', async t => {
  const f = await setup(t);
  for (let i = 0; i < 5; i++) await f.tick(f.broken);
  await f.rows('select cron.alter_job($1,active=>false)', [f.broken]);
  await f.inspect();
  assert.equal(await f.active(f.broken), false);
  assert.equal((await f.health(f.broken)).paused_at, null);
  assert.equal((await f.events(f.broken)).some(e => e.kind === 'paused'), false);
});

test('requires exact incident, reconciled effects, current repair and cleared hold to resume once', async t => {
  const f = await setup(t);
  for (let i = 0; i < 5; i++) await f.tick(f.broken);
  await f.inspect();
  const pause = (await f.events(f.broken)).find(e => e.kind === 'paused').run;
  const repair = 'select fixture.guarded_delivery()';
  const digest = (await f.rows("select encode(sha256(convert_to($1,'UTF8')),'hex') as digest", [repair]))[0].digest;
  const resume = (incident, sha, disposition, evidence) => f.rows(
    'select ops_guard.resume_reconciled($1,$2,$3,$4,$5)', [f.broken, incident, sha, disposition, evidence]);
  await assert.rejects(resume(pause, digest, 'no_effect', 'fixture:readback'), /no longer matches/);
  await f.rows('update cron.job set command=$2 where jobid=$1', [f.broken, repair]);
  await assert.rejects(resume(-1, digest, 'no_effect', 'fixture:readback'), /Current containment incident/);
  await assert.rejects(resume(pause, digest, null, 'fixture:readback'), { code: '23502' });
  await assert.rejects(resume(pause, digest, 'no_effect', ''), { code: '23514' });
  await f.rows('select ops_guard.set_operator_hold($1,true)', [f.broken]);
  await assert.rejects(resume(pause, digest, 'no_effect', 'fixture:readback'), /Operator hold/);
  await f.rows('select cron.alter_job($1,active=>true)', [f.broken]);
  await f.inspect();
  assert.equal(await f.active(f.broken), false);
  assert.equal((await f.events(f.broken)).filter(e => e.kind === 'held_reactivation').length, 1);
  await f.rows('select ops_guard.set_operator_hold($1,false)', [f.broken]);
  assert.equal(await f.active(f.broken), false);
  assert.deepEqual(await f.rows('select * from fixture.delivery'), []);
  await f.failure(f.broken, 'obsolete', 'running');
  await assert.rejects(resume(pause, digest, 'no_effect', 'fixture:readback'), /Inspect newer scheduler runs/);
  assert.equal(await f.active(f.broken), false);
  await f.rows("update cron.job_run_details set status='succeeded',end_time=clock_timestamp() where status='running'");
  await f.inspect();
  await resume(pause, digest, 'no_effect', 'fixture:readback');
  assert.equal(await f.active(f.broken), true);
  assert.equal((await f.health(f.broken)).identical, 0);
  await assert.rejects(resume(pause, digest, 'no_effect', 'fixture:readback'), /Current containment incident/);
  await f.tick(f.broken);
  await f.tick(f.broken);
  await f.inspect();
  assert.deepEqual(await f.rows('select * from fixture.delivery'), [{ assignment_id: 'valid' }]);
  assert.deepEqual(await f.rows('select evidence_ref, disposition from ops_guard.recoveries'),
    [{ evidence_ref: 'fixture:readback', disposition: 'no_effect' }]);
  assert.equal((await f.events(f.broken)).filter(e => e.kind === 'resumed').length, 1);
});

test('an unfinished run delays containment and a superseding success prevents a stale pause', async t => {
  const f = await setup(t);
  for (let i = 0; i < 5; i++) await f.tick(f.broken);
  const run = await f.failure(f.broken, 'obsolete', 'running');
  await f.inspect();
  assert.equal(await f.active(f.broken), true);
  assert.equal((await f.health(f.broken)).identical, 5);
  await f.rows("update cron.job_run_details set status='succeeded',end_time=clock_timestamp() where runid=$1", [run]);
  await f.inspect();
  assert.equal(await f.active(f.broken), true);
  assert.equal((await f.health(f.broken)).identical, 0);
  assert.equal((await f.events(f.broken)).some(e => e.kind === 'paused'), false);
});

test('an unsupported owner is reported while inspection of other jobs continues', async t => {
  const f = await setup(t);
  await f.rows("update cron.job set username='service_role' where jobid=$1", [f.broken]);
  for (let i = 0; i < 5; i++) await f.tick(f.broken);
  await f.tick(f.healthy);
  await f.inspect();
  assert.equal((await f.health(f.broken)).fault, '42501');
  assert.equal((await f.events(f.broken)).filter(e => e.kind === 'escalate').length, 1);
  assert.equal(await f.active(f.broken), true);
  assert.equal((await f.health(f.healthy)).last_result, 'succeeded');
});

test('upgrade preserves the original cursor and historical AED events', async t => {
  const f = await setup(t, false);
  for (const code of ['22P02', '22023', '23505']) await f.failure(f.broken, code);
  await f.inspect();
  const before = await f.events(f.broken);
  assert.deepEqual(before.filter(e => e.kind === 'escalate').map(e => e.identical), [1]);
  const cursor = (await f.health(f.broken)).cursor_id;
  await f.db.exec(sqlMigrations[2]);
  await f.inspect();
  assert.equal((await f.health(f.broken)).cursor_id, cursor);
  assert.deepEqual(await f.events(f.broken), before);
  await f.db.exec(verification);
});

test('a 1,048-result backlog is consumed in bounded scans with one warning and one pause', async t => {
  const f = await setup(t);
  await f.rows(`insert into cron.job_run_details(jobid,command,status,return_message,end_time)
    select jobid,command,'failed','22P02',clock_timestamp()
    from cron.job cross join generate_series(1,1048) where jobid=$1`, [f.broken]);
  for (const expected of [256, 512, 768, 1024, 1048]) {
    await f.tick(f.healthy);
    await f.inspect();
    assert.equal((await f.health(f.broken)).failures, expected);
    assert.equal(await f.active(f.broken), expected < 1048);
  }
  assert.equal(await f.tick(f.broken), null);
  const before = await f.events(f.broken);
  assert.deepEqual(before.filter(e => ['escalate', 'paused'].includes(e.kind))
    .map(e => [e.kind, e.identical]), [['escalate', 3], ['paused', 1048]]);
  await f.inspect();
  assert.deepEqual(await f.events(f.broken), before);
  assert.equal((await f.health(f.healthy)).last_result, 'succeeded');
});

test('failed pause readback retains incident evidence and reattempts containment without replay', async t => {
  const f = await setup(t);
  await f.db.exec(`create or replace function cron.alter_job(p_job bigint, active boolean)
    returns void language plpgsql as $$ begin return; end $$`);
  for (let i = 0; i < 5; i++) await f.tick(f.broken);
  await f.tick(f.healthy);
  await f.inspect();
  assert.equal(await f.active(f.broken), true);
  assert.equal((await f.health(f.broken)).fault, 'P0001');
  assert.equal((await f.health(f.healthy)).last_result, 'succeeded');
  const events = await f.events(f.broken);
  assert.equal(events.length, 5);
  assert.equal(events.filter(e => e.kind === 'escalate').length, 1);
  assert.equal(events.filter(e => e.kind === 'paused').length, 0);
  await f.db.exec(`create or replace function cron.alter_job(p_job bigint, active boolean)
    returns void language sql as $$
      update cron.job j set active=alter_job.active where j.jobid=p_job and j.username=current_user
    $$`);
  await f.inspect();
  assert.equal(await f.active(f.broken), false);
  assert.equal((await f.health(f.broken)).fault, null);
  assert.deepEqual((await f.events(f.broken)).filter(e => e.kind !== 'paused'), events);
});

test('interrupted inspection rolls back its pause and evidence, then replays once', async t => {
  const f = await setup(t);
  for (let i = 0; i < 5; i++) await f.tick(f.broken);
  await f.db.exec('begin');
  try {
    await f.inspect();
    assert.equal(await f.active(f.broken), false);
    assert.equal((await f.events(f.broken)).filter(e => e.kind === 'paused').length, 1);
  } finally {
    await f.db.exec('rollback');
  }
  assert.equal(await f.active(f.broken), true);
  assert.deepEqual(await f.events(f.broken), []);
  await f.inspect();
  await f.inspect();
  assert.equal(await f.active(f.broken), false);
  assert.deepEqual((await f.events(f.broken)).filter(e => ['escalate', 'paused'].includes(e.kind))
    .map(e => [e.kind, e.identical]), [['escalate', 3], ['paused', 5]]);
});
