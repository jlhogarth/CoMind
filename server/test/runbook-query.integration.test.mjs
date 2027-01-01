import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFileAudit, loadPrivatePrincipals } from '../dist/runbook/security.js';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Pool } from 'pg';
import { projectRunbookLanes } from '../../apps/primary-interface/src/drb-lanes.mjs';
import { buildRunbookQueryService } from '../dist/runbook/query-service.js';
import { createRunbookReadQuery, verifyRunbookReader } from '../dist/runbook/database.js';

import { createLifecycleLedger, createTestLifecycleLedger } from '../dist/runbook/lifecycle-ledger.js';
import { readLifecycleFreshness, runLifecycleCheck } from '../dist/runbook/lifecycle.js';
import { verifyRunBookSchedulerIdentity } from '../dist/runbook/lifecycle-scheduler.js';

const raw=process.env.DRB_TEST_ADMIN_URL;
test('isolated PostgreSQL 17 reader privilege and HTTP proof',{skip:!raw},async()=>{
 const url=new URL(raw);
 assert.ok(['127.0.0.1','localhost'].includes(url.hostname),'test must be loopback');
 assert.equal(url.pathname,'/drb_test','test database must be drb_test');
 const admin=new Pool({connectionString:raw});let reader,app,privateDirectory;
 try{
  const version=await admin.query('show server_version_num');assert.ok(Number(version.rows[0].server_version_num)>=170000);
  assert.equal((await admin.query("select to_regnamespace('comind_pm') as n")).rows[0].n,null,'requires fresh disposable database');
  for(const file of ['db/test/bootstrap_supabase_compat.sql','db/migrations/20261006_001_comind_pm_ledger.sql',
    'db/migrations/20261006_002_comind_pm_ledger_hardening.sql','db/migrations/20261016_001_durable_runbook_foundation.sql']){
   await admin.query(await readFile(new URL('../../'+file,import.meta.url),'utf8'));
  }
  const password=randomBytes(32).toString('hex');
  await admin.query(`CREATE ROLE comind_runbook_query_login LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`);
  await admin.query(await readFile(new URL('../../db/test/drb_002_reader.sql',import.meta.url),'utf8'));
  await admin.query(`INSERT INTO comind_pm.pm_projects(project_key,name) VALUES ('OTHER','Synthetic other project');
    INSERT INTO comind_pm.pm_work_items(project_id,work_key,title,item_type) SELECT id, project_key||'-FIXTURE', 'Synthetic lane', 'lane' FROM comind_pm.pm_projects;
    INSERT INTO comind_pm.pm_events(project_id,work_item_id,event_type,actor,summary) SELECT project_id,id,'action','test fixture','Synthetic event' FROM comind_pm.pm_work_items WHERE work_key like '%-FIXTURE';
    INSERT INTO comind_pm.pm_authorizations(project_id,work_item_id,event_id,authorization_type,decision,scope,authorized_by)
      SELECT project_id,work_item_id,id,'approval','approved','Synthetic scope','test fixture' FROM comind_pm.pm_events WHERE summary='Synthetic event';
    INSERT INTO comind_pm.pm_verifications(project_id,work_item_id,event_id,verification_type,check_name,outcome,verified_by)
      SELECT project_id,work_item_id,id,'fixture','Synthetic check','pass','test fixture' FROM comind_pm.pm_events WHERE summary='Synthetic event';`);
  url.username='comind_runbook_query_login';url.password=password;
  reader=new Pool({connectionString:url.toString(),max:1});
  await verifyRunbookReader(reader);
  await assert.rejects(verifyRunbookReader(admin),/least-privilege/);
  await admin.query('grant update on comind_pm.pm_projects to comind_runbook_query_login');
  await assert.rejects(verifyRunbookReader(reader),/least-privilege/);
  await admin.query('revoke update on comind_pm.pm_projects from comind_runbook_query_login');
  await admin.query('alter table comind_pm.pm_projects disable row level security');
  await assert.rejects(verifyRunbookReader(reader),/least-privilege/);
  await admin.query('alter table comind_pm.pm_projects enable row level security');
  await verifyRunbookReader(reader);
  for(const view of ['lane_state','timeline','authority','verification']){
   const result=await reader.query(`select project_key from comind_pm.v_runbook_${view}`);
   assert.ok(result.rows.length>0);assert.ok(result.rows.every(r=>r.project_key==='COMIND'));
  }
  for(const sql of ["insert into comind_pm.pm_projects(project_key,name) values ('EVIL','denied')",
    "update comind_pm.pm_work_items set title='denied'",'delete from comind_pm.pm_events',
    'truncate comind_pm.pm_events cascade','create table public.denied(id int)','set role service_role',
    'select * from comind_pm.pm_snapshots']){
   await assert.rejects(reader.query(sql),error=>error.code==='42501');
  }
  const read=createRunbookReadQuery(reader);
  await assert.rejects(read('select 1/0',[]));
  assert.equal((await read('select 42 as answer',[])).rows[0].answer,42,'connection recovers after rollback');
  await assert.rejects(read('select pg_sleep(5)',[]),error=>error.code==='57014');
  assert.equal((await read('select 42 as answer',[])).rows[0].answer,42,'connection recovers after timeout');
  const token=randomBytes(32).toString('hex');
  privateDirectory=await mkdtemp(join(tmpdir(),'drb-integration-'));
  const credentialPath=join(privateDirectory,'principals.json'),auditPath=join(privateDirectory,'access.jsonl');
  const identity={id:'fixture-consumer',token,expiresAt:'2099-01-01T00:00:00Z',projects:['COMIND','OTHER']};
  await writeFile(credentialPath,JSON.stringify([identity]),{mode:0o600});
  app=buildRunbookQueryService(read,[identity],Date.now,{
    loadPrincipals:()=>loadPrivatePrincipals(credentialPath),audit:createFileAudit(auditPath),
  });
  for(const kind of ['lanes','events','authority','verifications']){
   for(const project of ['COMIND','OTHER']){
    const res=await app.inject({method:'POST',url:'/v1/runbook/query',headers:{authorization:'Bearer '+token},payload:{kind,project}});
    assert.equal(res.statusCode,200);assert.equal(res.json().data.length>0,project==='COMIND');
    if(kind==='lanes' && project==='COMIND') {
     const projected=projectRunbookLanes(res.json(),'COMIND');
     const canonical=(await admin.query("select id,project_id from comind_pm.pm_work_items where work_key='COMIND-FIXTURE'")).rows[0];
     assert.equal(projected.records[0].sourceId,canonical.id);
     assert.equal(projected.records[0].source.project_id,canonical.project_id);
     assert.equal(projected.records[0].source.owner,null);
     assert.equal(projected.records[0].source.item_type,'lane');
     assert.equal(projected.coverage.total,null);
    }
   }
  }
  const req={method:'POST',url:'/v1/runbook/query',headers:{authorization:'Bearer '+token},payload:{kind:'lanes',project:'COMIND'}};
  await writeFile(credentialPath,JSON.stringify([{...identity,disabled:true}]));
  assert.equal((await app.inject(req)).statusCode,401,'revocation applies before DB read');
  await writeFile(credentialPath,JSON.stringify([identity]));
  await chmod(auditPath,0o644);
  const withheld=await app.inject(req);assert.equal(withheld.statusCode,503);assert.equal(withheld.json().data,undefined);
  await chmod(auditPath,0o600);assert.equal((await app.inject(req)).statusCode,200);
  const auditRecords=(await readFile(auditPath,'utf8')).trim().split('\n').map(JSON.parse);
  assert.ok(auditRecords.some(r=>r.status===401));assert.ok(auditRecords.some(r=>r.status===200));
  assert.equal(JSON.stringify(auditRecords).includes(token),false);
  // Share the existing disposable PostgreSQL fixture with the lifecycle contract.
  const lifecycleLedger = createTestLifecycleLedger(admin);
  const lifecycleSlot = { volumeId: 'isolated-lifecycle-fixture', scheduledFor: '2026-11-09T14:00:00.000Z' };
  assert.equal((await readLifecycleFreshness(lifecycleSlot, lifecycleLedger)).status, 'missed');
  const readSnapshot = async () => ({
    snapshot: {
      documentId: lifecycleSlot.volumeId,
      revisionId: 'test-revision',
      tabs: [{ tabId: 't.0', body: { content: [{ endIndex: 750001 }] } }],
    },
  });
  const [first, retry] = await Promise.all(Array.from({ length: 2 }, () =>
    runLifecycleCheck(lifecycleSlot, lifecycleLedger, readSnapshot, () => '2026-11-09T14:01:00.000Z')));
  assert.deepEqual(first, retry);
  assert.equal(first.evaluation.size, 'escalation');
  assert.equal(first.evaluation.rollover, 'blocked');
  const stored = await admin.query(`SELECT id, outcome, details FROM comind_pm.pm_events
    WHERE source_system = 'supabase' AND source_ref = $1`, [
    `drb-003:test:${lifecycleSlot.volumeId}:${lifecycleSlot.scheduledFor}`,
  ]);
  assert.deepEqual(stored.rows, [{ id: first.eventId, outcome: 'blocked', details: first.evaluation }]);
  assert.equal((await readLifecycleFreshness(lifecycleSlot, lifecycleLedger)).status, 'current');
  const cliPath = new URL('../dist/runbook/lifecycle-cli.js', import.meta.url);
  const execute = promisify(execFile);
  const command = (...args) => execute(process.execPath, [cliPath.pathname, ...args], {
    env: { ...process.env, DRB_TEST_ADMIN_URL: raw },
  });
  const cliSlot = { ...lifecycleSlot, scheduledFor: new Date(Date.now() - 60_000).toISOString() };
  const cliArgs = [cliSlot.volumeId, cliSlot.scheduledFor];
  await assert.rejects(command('status', ...cliArgs), error =>
    error.code === 2 && JSON.parse(error.stdout).status === 'missed');
  const fixturePath = join(privateDirectory, 'lifecycle.json');
  await writeFile(fixturePath, JSON.stringify({
    ...await readSnapshot(),
    retention: [{ classification: 'routine', hold: 'unknown' }],
  }));
  const cliReceipt = JSON.parse((await command('check', ...cliArgs, fixturePath)).stdout);
  assert.deepEqual(cliReceipt.evaluation.retention.dispositions, ['blocked_missing_retention_evidence']);
  const cliStatus = JSON.parse((await command('status', ...cliArgs)).stdout);
  assert.deepEqual(cliStatus, { status: 'current', receipt: cliReceipt });
  for (const file of [
    '20261110_001_drb_004_live_runbook.sql', 'verify_20261110_001_drb_004_live_runbook.sql',
    '20261112_001_drb_004_hosted_roles.sql', 'verify_20261112_001_drb_004_hosted_roles.sql',
    '20261224_001_drb_004_recovery.sql', 'verify_20261224_001_drb_004_recovery.sql',
  ]) {
    await admin.query(await readFile(new URL('../../db/migrations/' + file, import.meta.url), 'utf8'));
  }
  const due = (await admin.query('SELECT public.comind_runbook_lifecycle_due_at(now()) AS due')).rows[0].due.toISOString();
  const monitored = { volumeId: 'isolated-scheduled-doc', scheduledFor: due };
  await admin.query('INSERT INTO comind_drb_test.runbook_binding(volume_id) VALUES ($1)', [monitored.volumeId]);
  for (const file of [
    '20261227_001_drb_004_binding_fence.sql', 'verify_20261227_001_drb_004_binding_fence.sql',
  ]) {
    await admin.query(await readFile(new URL('../../db/migrations/' + file, import.meta.url), 'utf8'));
  }
  const schedulerPassword = randomBytes(24).toString('hex');
  await admin.query(`ALTER ROLE comind_runbook_scheduler_login LOGIN PASSWORD '${schedulerPassword}'`);
  const schedulerUrl = new URL(raw);
  schedulerUrl.username = 'comind_runbook_scheduler_login';
  schedulerUrl.password = schedulerPassword;
  const schedulerPool = new Pool({ connectionString: schedulerUrl.toString() });
  let scheduled, scheduledReplay;
  try {
    await verifyRunBookSchedulerIdentity(schedulerPool);
    await assert.rejects(verifyRunBookSchedulerIdentity(admin), /scheduler database identity rejected/);
    const held = (await schedulerPool.query('SELECT * FROM comind_drb_test.scheduler_binding()')).rows[0];
    assert.deepEqual(held, {volume_id: monitored.volumeId, generation: '1', monitor_ready: false, due_at: new Date(due)});
    await admin.query('UPDATE comind_drb_test.runbook_binding SET monitor_ready = true');
    const bound = (await schedulerPool.query('SELECT * FROM comind_drb_test.scheduler_binding()')).rows[0];
    assert.deepEqual(bound, {volume_id: monitored.volumeId, generation: '2', monitor_ready: true, due_at: new Date(due)});
    const scheduledLedger = createLifecycleLedger(schedulerPool, 'scheduled', bound.generation);
    const evaluateScheduled = () => runLifecycleCheck(monitored, scheduledLedger, async () => ({
      snapshot: { documentId: monitored.volumeId, tabs: [{ tabId: 't.0', body: { content: [{ endIndex: 338885 }] } }] },
    }));
    [scheduled, scheduledReplay] = await Promise.all([evaluateScheduled(), evaluateScheduled()]);
    assert.deepEqual(scheduled, scheduledReplay);
    await assert.rejects(scheduledLedger.record({ ...scheduled.evaluation, volumeId: 'wrong-volume' }),
      error => error.code === '22023');
    await assert.rejects(schedulerPool.query('SELECT * FROM comind_drb_test.record_scheduler_receipt($1::jsonb)',
      [JSON.stringify(scheduled.evaluation)]), error => error.code === '42501');
    // A real second database connection must not change binding while the fenced
    // writer transaction has its share lock, even when replaying a valid receipt.
    const writer = await schedulerPool.connect();
    const rotator = await admin.connect();
    try {
      await writer.query('BEGIN');
      const replay = await writer.query(
        'SELECT * FROM comind_drb_test.record_bound_scheduler_receipt($1::jsonb, $2::bigint)',
        [JSON.stringify(scheduled.evaluation), bound.generation],
      );
      assert.equal(replay.rows[0].id, scheduled.eventId);
      await rotator.query('BEGIN');
      await rotator.query("SET LOCAL lock_timeout = '250ms'");
      await assert.rejects(rotator.query('UPDATE comind_drb_test.runbook_binding SET monitor_ready = false'),
        error => error.code === '55P03');
    } finally {
      await rotator.query('ROLLBACK');
      rotator.release();
      await writer.query('ROLLBACK');
      writer.release();
    }
    await admin.query('UPDATE comind_drb_test.runbook_binding SET monitor_ready = false');
    await assert.rejects(scheduledLedger.record(scheduled.evaluation), error => error.code === '22023');
    await admin.query('UPDATE comind_drb_test.runbook_binding SET monitor_ready = true');
    const resumed = (await schedulerPool.query('SELECT * FROM comind_drb_test.scheduler_binding()')).rows[0];
    assert.equal(resumed.generation, '4');
    await assert.rejects(scheduledLedger.record(scheduled.evaluation), error => error.code === '22023');
    const newestLedger = createLifecycleLedger(schedulerPool, 'scheduled', resumed.generation);
    assert.equal((await newestLedger.record(scheduled.evaluation)).eventId, scheduled.eventId);
  } finally {
    await schedulerPool.end();
  }
  const operatorClient = await admin.connect();
  try {
    await operatorClient.query('SET ROLE comind_runbook_console_login');
    const result = await operatorClient.query('SELECT comind_drb_test.console_status() AS status');
    const lifecycle = result.rows[0].status;
    assert.equal(lifecycle.scheduled_receipt_id, scheduled.eventId);
    assert.equal(lifecycle.latest.trigger, 'scheduled');
    assert.equal(lifecycle.latest.units, 338884);
    assert.equal(lifecycle.latest.rollover, 'blocked');
  } finally {
    await operatorClient.query('RESET ROLE');
    operatorClient.release();
  }
  const original=(await admin.query("select name from comind_pm.pm_projects where project_key='COMIND'")).rows[0].name;
  await assert.rejects(read("update comind_pm.pm_projects set name='denied'",[]));
  assert.equal((await admin.query("select name from comind_pm.pm_projects where project_key='COMIND'")).rows[0].name,original);
 }finally{if(app)await app.close();if(reader)await reader.end();await admin.end();if(privateDirectory)await rm(privateDirectory,{recursive:true,force:true});}
});
