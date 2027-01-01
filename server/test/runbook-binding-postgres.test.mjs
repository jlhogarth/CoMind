import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

test('PostgreSQL 17: real migrations, previous fixture, fence reapply, grants, stale writes and rollback', async () => {
  const db = new PGlite({extensions:{pgcrypto}});
  const sql = async path => db.exec(await readFile(new URL('../../' + path, import.meta.url), 'utf8'));
  try {
    assert.match((await db.query('select version()')).rows[0].version, /PostgreSQL 17/);
    await db.exec('create schema extensions; create role anon; create role authenticated; create role service_role;');
    for (const name of ['20261006_001_comind_pm_ledger','20261006_002_comind_pm_ledger_hardening','20261016_001_durable_runbook_foundation',
      '20261110_001_drb_004_live_runbook','20261112_001_drb_004_hosted_roles','20261224_001_drb_004_recovery']) await sql('db/migrations/'+name+'.sql');
    const before = (await db.query('select id, source_ref, details from comind_pm.pm_events order by id')).rows;
    await sql('db/test/drb_004_recovery_fixture.sql');
    for(let i=0;i<2;i++) await sql('db/migrations/20261227_001_drb_004_binding_fence.sql');
    await sql('db/migrations/verify_20261227_001_drb_004_binding_fence.sql');
    await sql('db/test/drb_004_binding_fence_fixture.sql');
    assert.deepEqual((await db.query('select id, source_ref, details from comind_pm.pm_events order by id')).rows,before);
    assert.equal((await db.query('select count(*)::int as n from comind_drb_test.runbook_binding')).rows[0].n,0);
  } finally { await db.close(); }
});

test('DRB-004 workflow uses the runtime binding without a static Docs target', async () => {
  const workflow = await readFile(new URL('../../.github/workflows/drb-004-runbook-test.yml', import.meta.url), 'utf8');
  assert.match(workflow, /node dist\/runbook\/lifecycle-once\.js/);
  assert.doesNotMatch(workflow, /DRB_RUNBOOK_GOOGLE_DOC_ID|docs\.google(?:apis)?\.com\//);
});
