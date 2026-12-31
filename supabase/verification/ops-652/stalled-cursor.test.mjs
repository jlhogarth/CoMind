import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const load = name => readFile(new URL(name, import.meta.url), 'utf8');
const migrations = await Promise.all([
  '20261213043602_ops_652_test_scheduler_guard.sql',
  '20261213044204_ops_652_verify_scheduler_pause.sql',
  '20261215200000_ops_652_reconcile_scheduler_recovery.sql',
  '20261230062535_ops_652_detect_stalled_cursor.sql',
].map(name => load('../../migrations/' + name)));

const idleSQL = await load('../../migrations/20261231033523_ops_652_bound_idle_scans.sql');

for (const staged of [false, true]) {
  test(`detects a silent stall and preserves execution state with the ${staged ? 'staged' : 'installed'} inspector`, async t => {
    const db = new PGlite();
    t.after(() => db.close());
    const rows = async (sql, args) => (await db.query(sql, args)).rows;
    await rows("update pg_database set datname='fixture_unused_postgres' where datname='postgres'");
    await rows("update pg_database set datname='postgres' where datname='template1'");
    await db.exec(await load('fixture.sql'));
    for (const migration of migrations.slice(0, staged ? 3 : 2)) await db.exec(migration);
    await db.exec(migrations[3]);
    await db.exec(idleSQL);
    await db.exec(migrations[3]);
    await db.exec(idleSQL);
    const ids = await rows("select jobid from cron.job where jobname <> 'ops-652-watch' order by jobid");
    const [blocked, running] = ids.map(x => x.jobid);
    await rows("insert into cron.job_run_details(jobid,command,status) select $1, 'select 1', 'succeeded' from generate_series(1,300)",[running]);
    await rows("select ops_guard.inspect()");
    const [idle] = await rows("select cursor_id,empty_through,fault from ops_guard.health where job=$1",[blocked]);
    assert.equal(idle.fault,null);
    assert.equal(idle.cursor_id,0);
    assert.equal(idle.empty_through,236);
    assert.equal((await rows("select cursor_id from ops_guard.health where job=$1",[running]))[0].cursor_id,256);
    await rows("select ops_guard.inspect()");
    assert.equal((await rows("select cursor_id from ops_guard.health where job=$1",[running]))[0].cursor_id,300);
    const [held] = await rows("select cron.schedule('operator-held','* * * * *','select 1') as job");
    const [recent] = await rows("select cron.schedule('recent-completion','* * * * *','select 1') as job");
    const insertRun = async (job, status, time) => (await rows(
      "insert into cron.job_run_details(jobid,command,status,end_time) values($1,'select 1',$2,$3) returning runid",
      [job, status, time]))[0].runid;
    const stuck = await insertRun(blocked, 'connecting', null);
    const later = await insertRun(blocked, 'succeeded', '2026-12-29 11:39:00+00');
    await insertRun(running, 'running', null);
    await insertRun(held.job, 'connecting', null);
    await insertRun(held.job, 'succeeded', '2026-12-29 11:39:00+00');
    await insertRun(recent.job, 'connecting', null);
    await insertRun(recent.job, 'succeeded', '2026-12-29 11:41:45+00');
    await rows('select cron.alter_job($1,active=>false)', [held.job]);
    await rows('select ops_guard.inspect()');
    if (staged) {
      await rows('select ops_guard.set_operator_hold($1,true)', [held.job]);
    }
    const event = () => rows("select job,run,failures,identical from ops_guard.events where kind='cursor_stalled'");
    const snapshot = () => rows("select job,cursor_id,paused_at,fault from ops_guard.health order by job");
    await rows("update ops_guard.pulse set checked='2026-12-29 11:41:00+00'");
    await rows("delete from ops_guard.events where kind='cursor_stalled'");
    const before = await snapshot();
    const jobs = await rows('select jobid,active,command from cron.job order by jobid');
    await rows("update ops_guard.pulse set checked='2026-12-29 11:41:30+00'");
    assert.deepEqual(await event(), []);
    await rows("update ops_guard.pulse set checked='2026-12-29 11:42:00+00'");
    assert.deepEqual(await event(), [{ job: blocked, run: stuck, failures: 0, identical: 0 }]);
    await rows("update ops_guard.pulse set checked='2026-12-29 11:42:15+00'");
    assert.equal((await event()).length, 1);
    assert.deepEqual(await snapshot(), before);
    assert.deepEqual(await rows('select jobid,active,command from cron.job order by jobid'), jobs);
    await rows("update ops_guard.pulse set checked='2026-12-29 11:43:00+00'");
    assert.equal((await event()).filter(x => x.job === blocked).length, 1);
    await rows("update cron.job_run_details set status='succeeded',end_time='2026-12-29 11:39:00+00' where runid=$1", [stuck]);
    await rows('select ops_guard.inspect()');
    assert.equal((await rows('select cursor_id from ops_guard.health where job=$1', [blocked]))[0].cursor_id, later);
    assert.equal((await event()).filter(x => x.job === blocked).length, 1);
    assert.equal((await rows("select has_function_privilege('anon','ops_guard.detect_stalled_cursor()','EXECUTE') as permitted"))[0].permitted, false);
    await db.exec('drop trigger detect_stalled_cursor on ops_guard.pulse; drop function ops_guard.detect_stalled_cursor()');
    await rows('select ops_guard.inspect()');
  });
}
