import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const sqlFile = (path) => readFile(new URL('../../db/' + path, import.meta.url), 'utf8');
const caseId = '1a000000-0000-4000-8000-000000000001';
const receipt = '1a000000-0000-4000-8000-000000000002';
const subject = '1a000000-0000-4000-8000-000000000003';
const session = '1a000000-0000-4000-8000-000000000004';
const actor = '1a000000-0000-4000-8000-000000000005';
const otherSubject = '1a000000-0000-4000-8000-000000000006';
const otherSession = '1a000000-0000-4000-8000-000000000007';
const sourceRevision = 'a'.repeat(40);
const due = '2026-11-30T14:00:00.000Z';
const checked = '2026-11-30T14:35:00.000Z';
const claims = (sub, session_id) => JSON.stringify({ sub, session_id });
const ownClaims = claims(subject, session);
const noRun = (code) => (error) => error.code === code;

async function setup(db) {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA auth;
    CREATE SCHEMA comind;
    CREATE SCHEMA comind_pm;
    CREATE SCHEMA comind_drb_test;
    CREATE TABLE comind_drb_test.runbook_binding (singleton boolean PRIMARY KEY, volume_id text);
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email_confirmed_at timestamptz, deleted_at timestamptz);
    CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid, not_after timestamptz);
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
    $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
    CREATE TABLE comind.cm_actor (actor_id uuid PRIMARY KEY, kind text, meta jsonb);
    CREATE TABLE comind.cm_agent_operations_operator (user_id uuid PRIMARY KEY);
    CREATE TABLE comind_pm.pm_projects (id int PRIMARY KEY, project_key text);
    CREATE TABLE comind_pm.pm_events (id uuid PRIMARY KEY, project_id int, actor text, event_type text,
      source_system text, source_ref text, details jsonb);
  `);
  // Use the exact receipt reader without provisioning the separate scheduler writer.
  const drb = await sqlFile('migrations/20261112_001_drb_004_hosted_roles.sql');
  const reader = drb.match(/create or replace function comind_drb_test\.scheduler_receipt\([\s\S]+?\$\$;/i);
  assert.ok(reader, 'Expected the canonical DRB receipt reader');
  await db.exec(reader[0]);
  for (const file of [
    'migrations/20261030133633_ger_002_epistemic_case_persistence_contract.sql',
    'migrations/20261030133740_ger_002_epistemic_persistence_hardening.sql',
    'operations/ger_006_operational_test_reader.sql',
    'operations/ger_006_operational_test_review.sql',
  ]) await db.exec(await sqlFile(file));

  await db.exec(`
    INSERT INTO auth.users VALUES ('${subject}',now(),NULL), ('${otherSubject}',now(),NULL);
    INSERT INTO auth.sessions VALUES ('${session}','${subject}',NULL), ('${otherSession}','${otherSubject}',NULL);
    INSERT INTO comind.cm_agent_operations_operator VALUES ('${subject}'), ('${otherSubject}');
    INSERT INTO comind.cm_actor VALUES ('${actor}','person',jsonb_build_object('cfr_test_auth_user_id','${subject}'));
    INSERT INTO comind_pm.pm_projects VALUES (1,'COMIND');
    INSERT INTO comind_drb_test.runbook_binding VALUES (true,'isolated-fixture');
    INSERT INTO comind_pm.pm_events VALUES ('${receipt}',1,'DRB-004','verification','supabase',
      'drb-004:scheduled:isolated-fixture:${due}', jsonb_build_object('scheduledFor','${due}',
      'checkedAt','${checked}','policyVersion',1,'size','review','rollover','blocked'));
    WITH input AS (
      SELECT jsonb_build_object('fixture',false,'source_receipt_id','${receipt}','due_at','${due}',
        'observed_at','${checked}','rollover','blocked','source_revision','${sourceRevision}',
        'authority_state','awaiting_case_specific_review') AS payload
    ), opened AS (
      INSERT INTO comind.cm_epistemic_case(case_id,case_key,subject_ref,purpose,environment,
        initial_rigor_class,policy_version,data_classification,retention_profile_key,opened_at,opened_by_ref,
        case_digest,case_payload)
      SELECT '${caseId}','ger-006:test:drb-receipt:${receipt}','drb-004:test:scheduler-receipt:${receipt}',
        'Isolated operational review fixture','test',1,'drb-004-lifecycle:1','INTERNAL','ger-test',
        now(),'test:setup',encode(sha256(convert_to(payload::text,'UTF8')),'hex'),payload FROM input
      RETURNING *
    )
    INSERT INTO comind.cm_epistemic_event(event_key,case_id,event_type,actor_ref,rationale,policy_version,
        recorded_at,event_digest,event_payload)
    SELECT 'fixture:open',case_id,'case_opened','test:setup','Bind fixture evidence',policy_version,
      now(),case_digest,case_payload FROM opened;
    INSERT INTO comind.cm_ger006_operational_test_binding(singleton,case_id,case_digest,reviewer_actor_id)
      SELECT true,case_id,case_digest,'${actor}' FROM comind.cm_epistemic_case;
  `);
}

async function call(db, jwt, args) {
  await db.query("SELECT set_config('request.jwt.claims',$1,false)", [jwt]);
  await db.exec('SET ROLE authenticated');
  try {
    const result = await db.query('SELECT public.operator_ger006_operational_test_review($1,$2,$3,$4) AS result', args);
    return result.rows[0].result;
  } finally {
    await db.exec('RESET ROLE');
  }
}

function worker(mode, directory, args) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { PGlite } from '@electric-sql/pglite';
    const [directory, mode, jwt, encoded] = process.argv.slice(1);
    const db = await PGlite.create(directory);
    await db.query("SELECT set_config('request.jwt.claims',$1,false)", [jwt]);
    await db.exec('SET ROLE authenticated');
    const { rows } = await db.query('SELECT public.operator_ger006_operational_test_review($1,$2,$3,$4) AS result',
      JSON.parse(encoded));
    await db.close();
    if (mode === 'interrupt') process.exit(75);
    console.log(JSON.stringify(rows[0].result));
  `, directory, mode, ownClaims, JSON.stringify(args)], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 30_000,
  });
}

test('GER operational review commits once and a replacement recovers the same receipt', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ger-review-'));
  let db;
  try {
    db = await PGlite.create(directory);
    await setup(db);
    const { rows: [row] } = await db.query('SELECT case_digest::text FROM comind.cm_epistemic_case WHERE case_id=$1', [caseId]);
    const args = [caseId, row.case_digest, null, null];
    const held = await call(db, ownClaims, args);
    assert.equal(held.state, 'held');
    assert.equal(held.sourceRevision, sourceRevision);
    const sign = [caseId, row.case_digest, held.sourceDigest, 'defer'];
    await assert.rejects(call(db, ownClaims, sign), noRun('42501'));

    // An independent read completes while the grant remains unapproved.
    const independent = await db.query('SELECT count(*)::int AS events FROM comind.cm_epistemic_event WHERE case_id=$1', [caseId]);
    assert.equal(independent.rows[0].events, 1);

    await db.query(`INSERT INTO comind.cm_ger006_operational_test_review_grant VALUES
      ($1,$2,$3,$4,'test:fixture-approval',clock_timestamp() + interval '5 minutes')`,
    [caseId, actor, row.case_digest, held.sourceDigest]);
    assert.equal((await call(db, ownClaims, args)).state, 'ready');
    await assert.rejects(call(db, claims(otherSubject, otherSession), sign), noRun('42501'));
    await assert.rejects(call(db, claims(subject, otherSession), sign), noRun('42501'));
    await assert.rejects(call(db, ownClaims, [caseId, row.case_digest, 'b'.repeat(64), 'defer']), noRun('PT409'));
    await db.exec('SET ROLE anon');
    await assert.rejects(db.query('SELECT public.operator_ger006_operational_test_review($1,$2)', args.slice(0, 2)), noRun('42501'));
    await db.exec('RESET ROLE');
    await db.close();
    db = undefined;

    const interrupted = worker('interrupt', directory, sign);
    assert.equal(interrupted.status, 75, interrupted.stderr);
    assert.equal(interrupted.stdout, '');

    const replaced = worker('read', directory, args);
    assert.equal(replaced.status, 0, replaced.stderr);
    const acquired = JSON.parse(replaced.stdout);
    assert.equal(acquired.state, 'signed');
    assert.equal(acquired.disposition, 'defer');

    db = await PGlite.create(directory);
    const { rows } = await db.query(`SELECT e.event_id, e.event_digest, e.authority_ref,
      e.event_payload->>'source_digest' AS source_digest, e.prior_event_id IS NOT NULL AS bound
      FROM comind.cm_epistemic_event e WHERE e.case_id=$1 AND e.event_type='review_recorded'`, [caseId]);
    assert.deepEqual(rows, [{ event_id: acquired.receiptId, event_digest: acquired.receiptDigest,
      authority_ref: 'test:fixture-approval', source_digest: held.sourceDigest, bound: true }]);
    assert.deepEqual(await call(db, ownClaims, sign), acquired);
    await assert.rejects(call(db, ownClaims, [caseId, row.case_digest, held.sourceDigest, 'revise']), noRun('PT409'));
    await assert.rejects(call(db, claims(otherSubject, otherSession), args), noRun('42501'));
  } finally {
    await db?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
