import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const load = name => readFile(new URL(
  '../../db/operations/agcol004/continuity/forge/' + name + '.sql', import.meta.url
), 'utf8');

test('private FORGE admissions respect the exact scope horizon and survive safe replay', async t => {
  // No network or external database. Only the scope view and its dependencies are synthetic.
  const db = new PGlite();
  t.after(() => db.close());
  const migration = await load('fresh-admission');
  const rejectMigration = async pattern => {
    await assert.rejects(db.exec(migration), pattern);
    await db.exec('rollback');
  };
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema agcol004; create schema comind;
    create table agcol004.private_output(task_id uuid primary key);
    create table comind.cm_foundry_authorization_request(authorization_request_id uuid primary key);
    create table comind.cm_foundry_work_lease(task_id uuid primary key, state text,
      fencing_epoch bigint, attempt_count integer, not_before timestamptz);
    create table agcol004.work_scope(task_id uuid, target text, rid uuid, principal text, deadline timestamptz);
    insert into comind.cm_foundry_authorization_request values(gen_random_uuid());
    insert into comind.cm_foundry_work_lease values(gen_random_uuid(),'ready',0,0,'infinity');
    insert into agcol004.work_scope select task_id,repeat('c',64),authorization_request_id,
      'agcol004_6bd538e50ff84a6ab7d31c4d1472b61b',now()+interval '10 minutes'
      from comind.cm_foundry_work_lease cross join comind.cm_foundry_authorization_request;
  `);
  for (const name of ['admission', 'review-admission', 'ballot']) await db.exec(await load(name));
  await db.exec('alter table agcol004.forge_host_admission add column request_id text');
  await rejectMigration(/incompatible or partial/);
  await db.exec('alter table agcol004.forge_host_admission drop column request_id');
  await db.exec(migration);
  await db.exec(migration);

  const insert = `insert into agcol004.forge_host_admission
    (run_id, revision, task_id, target, qualified_review_run, reviewer_run_id,
      expires_at, request_id, qualification_envelope)
    select 3, repeat('b',40), task_id, target, 4, 4, deadline, rid,
      '{"message":"synthetic","signature":"synthetic"}'::jsonb from agcol004.work_scope`;
  await assert.rejects(db.exec(insert.replace('deadline,', "deadline+interval '1 microsecond',")), /fresh independent/);
  await db.exec(insert);
  await rejectMigration(/active admission/);
  await db.exec('update agcol004.forge_host_admission set revoked_at=clock_timestamp()');
  await db.exec(migration);
  await assert.rejects(db.exec(insert.replace('select 3,', 'select 5,').replace('4, 4,','6, 6,')), /one_fresh_task/);
  await assert.rejects(db.exec('update agcol004.forge_host_admission set revoked_at=null'), /immutable/);
  assert.equal((await db.query('select run_id from agcol004.forge_host_admission where revoked_at is not null')).rows.length, 1);

  await db.exec(`drop index agcol004.forge_host_admission_one_fresh_task;
    create index forge_host_admission_one_fresh_task on agcol004.forge_host_admission(task_id)`);
  await rejectMigration(/incompatible or partial/);
});
