import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = '20261228_001_ncap_native_test_binding.sql';
const readMigration = name => readFile(new URL('../../db/migrations/' + name, import.meta.url), 'utf8');

test('native migration enforces exact approval, renewal, uniqueness, and cleanup transitions', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  // Minimal isolated catalog for the actual migration functions. No connection
  // string or provider credentials are read by this test.
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE SCHEMA comind;
    CREATE TABLE comind.cm_conversation (conv_id uuid PRIMARY KEY);
    CREATE TABLE comind.cm_message
      (msg_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), conv_id uuid, role text, content text,
       created_at timestamptz DEFAULT clock_timestamp());
    CREATE TABLE comind.cm_foundry_capability
      (capability_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), capability_code text UNIQUE,
       description text, action text, target_kind text, max_authority text, risk_class text,
       cost_bearing boolean, adapter text);
    CREATE TABLE comind.cm_project (project_id uuid, org_id uuid, project_code text);
    CREATE TABLE comind.cm_actor (actor_id uuid, org_id uuid, kind text);
    CREATE TABLE comind.cm_org_member (actor_id uuid, org_id uuid, role text);
    CREATE TABLE comind.cm_paid_api_access_proposal
      (proposal_id uuid PRIMARY KEY, project_id uuid, authorization_request_id uuid,
       authorization_decision_id uuid, currency text, model_or_service text, max_spend numeric,
       max_requests int, max_input_tokens int, max_output_tokens int, max_total_tokens int,
       max_retries int, max_tool_calls int, proposal_status text, approval_expires_at timestamptz);
    CREATE TABLE comind.cm_budget_authority_binding
      (binding_id uuid, project_id uuid, execution_kind text, conversation_id uuid, envelope_id bigint);
    CREATE TABLE public.comind_workflow_cost_envelopes
      (id bigint, environment text, currency text, hard_limit_amount numeric);
    CREATE TABLE comind.cm_foundry_authorization_request
      (authorization_request_id uuid, project_id uuid, capability_id uuid, authority_level text,
       status text, environment text, target_kind text, target_ref text, evidence_refs jsonb, expires_at timestamptz);
    CREATE TABLE comind.cm_foundry_authorization_decision
      (authorization_decision_id uuid, authorization_request_id uuid, decided_by_actor_id uuid,
       decision text, effective_until timestamptz);
    CREATE TABLE comind.cm_ncap_test_control
      (proposal_id uuid PRIMARY KEY, binding_id uuid, authorization_decision_id uuid, scope_kind text,
       funding_kind text, api_organization_id text, api_project_id text, max_parallel int,
       max_request_usd numeric, starts_at timestamptz, expires_at timestamptz, state text);
    CREATE TABLE comind.cm_ncap_test_proposal_approver
      (proposal_id uuid, approver_actor_id uuid, granted_at timestamptz, expires_at timestamptz, revoked_at timestamptz);
    CREATE TABLE comind.cm_ncap_test_claim (proposal_id uuid, state text);
  `);
  const sql = await readMigration(migration);
  await db.exec(sql);
  await db.exec(sql);
  await db.exec(await readMigration('verify_' + migration));

  const uuid = n => `00000000-0000-4000-8000-00000000000${n}`;
  const [conv, proposal, binding, project, org, actor, request, decision] =
    Array.from({ length: 8 }, (_, i) => uuid(i + 1));
  const revision = 'a'.repeat(40), writer = 'b'.repeat(64), reader = 'c'.repeat(64);
  await db.exec(`
    INSERT INTO comind.cm_conversation VALUES ('${conv}');
    INSERT INTO comind.cm_message (conv_id,role,content) VALUES ('${conv}','user','Reply with the word READY.');
    INSERT INTO comind.cm_project VALUES ('${project}','${org}','CINT');
    INSERT INTO comind.cm_actor VALUES ('${actor}','${org}','person');
    INSERT INTO comind.cm_org_member VALUES ('${actor}','${org}','owner');
    INSERT INTO comind.cm_paid_api_access_proposal VALUES
      ('${proposal}','${project}','${request}','${decision}','USD','gpt-6-luna',0.02,
       2,1000,64,1064,0,0,'approved',clock_timestamp()+interval '30 minutes');
    INSERT INTO comind.cm_budget_authority_binding VALUES ('${binding}','${project}','conversation','${conv}',1);
    INSERT INTO public.comind_workflow_cost_envelopes VALUES (1,'test','USD',0.02);
    INSERT INTO comind.cm_foundry_authorization_request
      SELECT '${request}','${project}',capability_id,'C2','approved','isolated','paid_api_proposal',
             '${proposal}','["github:commit:${revision}","synthetic-retention"]',clock_timestamp()+interval '30 minutes'
      FROM comind.cm_foundry_capability WHERE capability_code='ncap.test.conversations';
    INSERT INTO comind.cm_foundry_authorization_decision
      VALUES ('${decision}','${request}','${actor}','approved',clock_timestamp()+interval '30 minutes');
    INSERT INTO comind.cm_ncap_test_control VALUES ('${proposal}','${binding}','${decision}','group',
      'cash','org_test','proj_test',1,0.01,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '40 seconds','active');
    INSERT INTO comind.cm_ncap_native_test_binding
      (conversation_id,proposal_id,provider_conversation_id,api_organization_id,api_project_id,
       tenant_key,project_scope_key,revision,credential_digest,retention_approval_ref,retention_expires_at,state)
      VALUES ('${conv}','${proposal}','conv_fixture','org_test','proj_test','tenant','scope',
       '${revision}','${writer}','synthetic-retention',clock_timestamp()+interval '2 minutes','active');
  `);
  const scope = [proposal, binding, conv, 'org_test', 'proj_test', revision, writer];
  const read = (parameters = scope) => db.query(
    'SELECT * FROM comind.cm_ncap_read_native_test_binding($1,$2,$3,$4,$5,$6,$7)', parameters);
  assert.equal((await read()).rows.length, 0, 'owner cannot bypass the native approver grant');
  await db.exec(`INSERT INTO comind.cm_ncap_test_proposal_approver VALUES
    ('${proposal}','${actor}',clock_timestamp()-interval '1 minute',clock_timestamp()+interval '30 minutes',NULL)`);
  assert.deepEqual((await read()).rows[0].history, [{ role: 'user', content: 'Reply with the word READY.' }]);
  assert.equal((await read([...scope.slice(0, -1), 'wrong'])).rows.length, 0);
  assert.equal((await read([...scope.slice(0, 4), 'proj_wrong', ...scope.slice(5)])).rows.length, 0);
  assert.equal((await db.query(
    `SELECT comind.cm_ncap_test_approver_is_eligible(
      $1,$2,(SELECT capability_id FROM comind.cm_foundry_capability WHERE capability_code='ncap.test.conversations'),
      'responses.create','root') AS allowed`, [proposal, actor])).rows[0].allowed, false);
  const before = Date.parse((await read()).rows[0].expires_at);
  const renew = () => db.query(
    'SELECT comind.cm_ncap_renew_native_test_window($1,$2,$3,$4,$5,$6,$7) AS renewed', scope);
  assert.equal((await renew()).rows[0].renewed, true);
  const after = Date.parse((await read()).rows[0].expires_at);
  assert.ok(after > before && after < Date.now() + 125_000);
  await db.exec("UPDATE comind.cm_ncap_test_control SET expires_at=clock_timestamp()-interval '1 second'");
  assert.equal((await read()).rows.length, 0);
  assert.equal((await renew()).rows[0].renewed, false);
  await db.exec(`UPDATE comind.cm_ncap_test_control SET state='paused';
    UPDATE comind.cm_ncap_native_test_binding
    SET state='cleanup',cleanup_approval_ref='synthetic-cleanup',cleanup_reader_digest='${reader}',
        cleanup_expires_at=clock_timestamp()+interval '2 minutes';
    INSERT INTO comind.cm_ncap_test_claim VALUES ('${proposal}','uncertain')`);
  const cleanup = (action, ids = null) => db.query(
    'SELECT * FROM comind.cm_ncap_native_test_cleanup($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [conv, proposal, 'org_test', 'proj_test', writer, reader, 'synthetic-cleanup', action, ids]);
  await assert.rejects(cleanup('read'), /reconciled native claims/);
  await db.exec("UPDATE comind.cm_ncap_test_claim SET state='reconciled'");
  assert.equal((await cleanup('read')).rows[0].items_verified, false);
  await cleanup('inventory', ['msg_fixture']);
  await assert.rejects(cleanup('verified', ['msg_fixture']), /must precede/);
  await assert.rejects(cleanup('inventory', ['msg_other']), /already sealed/);
  await cleanup('items_verified', ['msg_fixture']);
  await cleanup('verified', ['msg_fixture']);
  assert.equal((await db.query('SELECT state FROM comind.cm_ncap_native_test_binding')).rows[0].state, 'deleted');
  assert.equal((await db.query('SELECT count(*)::int AS count FROM comind.cm_message')).rows[0].count, 1);
});
